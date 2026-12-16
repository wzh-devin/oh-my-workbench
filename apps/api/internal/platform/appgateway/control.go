package appgateway

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/netip"
	"slices"
	"sync"
	"time"

	core "github.com/envoyproxy/go-control-plane/envoy/config/core/v3"
	auth "github.com/envoyproxy/go-control-plane/envoy/service/auth/v3"
	discovery "github.com/envoyproxy/go-control-plane/envoy/service/discovery/v3"
	cache "github.com/envoyproxy/go-control-plane/pkg/cache/v3"
	resource "github.com/envoyproxy/go-control-plane/pkg/resource/v3"
	server "github.com/envoyproxy/go-control-plane/pkg/server/v3"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// Control serializes updates to one shared Envoy node. The last verified plan stays available for rollback.
type Control struct {
	node     string
	bind     netip.AddrPort
	cache    cache.SnapshotCache
	publish  sync.Mutex
	verified []Deployment
	mu       sync.Mutex
	pending  *update
}

type update struct {
	version      string
	streams      map[int64]map[string]string
	endpoints    bool
	result       chan error
	acknowledged *int64
}

// Register attaches state-of-the-world ADS and ext_authz to a private gRPC server, separate from the public API.
func Register(ctx context.Context, r *grpc.Server, node string, bind netip.AddrPort, gateway Authorizer) (*Control, error) {
	if node == "" || !bind.IsValid() || bind.Port() == 0 {
		return nil, errors.New("invalid Envoy node or listener")
	}
	c := &Control{node: node, bind: bind, cache: cache.NewSnapshotCache(true, cache.IDHash{}, nil)}
	callbacks := server.CallbackFuncs{StreamRequestFunc: c.request, StreamResponseFunc: c.sent, StreamClosedFunc: c.closed}
	discovery.RegisterAggregatedDiscoveryServiceServer(r, server.NewServer(ctx, c.cache, callbacks))
	auth.RegisterAuthorizationServer(r, &authorization{gateway: gateway})
	return c, nil
}

// sent records the exact nonce emitted on each stream and resource type. Nonces restart on reconnect.
func (c *Control) sent(_ context.Context, id int64, _ *discovery.DiscoveryRequest, out *discovery.DiscoveryResponse) {
	c.mu.Lock()
	defer c.mu.Unlock()
	p := c.pending
	if p == nil || p.acknowledged != nil || p.version != out.VersionInfo {
		return
	}
	if p.streams[id] == nil {
		p.streams[id] = map[string]string{}
	}
	p.streams[id][out.TypeUrl] = out.Nonce
}

// request accepts only a matching nonce and version. A NACK carries the previous version, not the failed one.
func (c *Control) request(id int64, req *discovery.DiscoveryRequest) error {
	if req.GetNode().GetId() != c.node {
		return status.Error(codes.PermissionDenied, "unknown gateway node")
	}
	if req.ResponseNonce == "" {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	p := c.pending
	if p == nil || p.acknowledged != nil || p.streams[id][req.TypeUrl] != req.ResponseNonce {
		return nil
	}
	logger := slog.With("node", c.node, "stream", id, "resource", req.TypeUrl, "version", p.version, "nonce", req.ResponseNonce)
	if req.ErrorDetail != nil {
		logger.Warn("gateway: xDS NACK", "code", req.ErrorDetail.Code)
		p.result <- fmt.Errorf("Envoy rejected %s for %s (code %d)", req.TypeUrl, p.version, req.ErrorDetail.Code)
		c.pending = nil
		return nil
	}
	if req.VersionInfo != p.version {
		return nil
	}
	logger.Info("gateway: xDS ACK")
	// Empty values mark acknowledged types. Missing entries have not been sent on this stream.
	received := p.streams[id]
	received[req.TypeUrl] = ""
	for _, kind := range []string{resource.ClusterType, resource.EndpointType, resource.ListenerType, resource.RouteType} {
		if kind == resource.EndpointType && !p.endpoints {
			continue
		}
		if nonce, ok := received[kind]; !ok || nonce != "" {
			return nil
		}
	}
	p.acknowledged = &id
	p.result <- nil
	return nil
}

// closed invalidates all acknowledgements from a stream that disconnects before the probe completes.
func (c *Control) closed(id int64, node *core.Node) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.pending != nil {
		delete(c.pending.streams, id)
	}
	slog.Info("gateway: ADS disconnected", "node", node.GetId(), "stream", id)
}

// push correlates a complete set of acknowledgements and keeps the selected stream pinned through probing.
func (c *Control) push(ctx context.Context, graph *cache.Snapshot, probe func(context.Context) error) error {
	p := &update{version: graph.GetVersion(resource.RouteType), streams: map[int64]map[string]string{}, endpoints: len(graph.GetResources(resource.EndpointType)) > 0, result: make(chan error, 1)}
	c.mu.Lock()
	c.pending = p
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		if c.pending == p {
			c.pending = nil
		}
		c.mu.Unlock()
	}()
	if err := c.cache.SetSnapshot(ctx, c.node, graph); err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case err := <-p.result:
		if err != nil {
			return err
		}
	}
	if probe != nil {
		if err := probe(ctx); err != nil {
			return err
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, connected := p.streams[*p.acknowledged]; !connected {
		return errors.New("gateway ADS disconnected before verification")
	}
	return ctx.Err()
}

// Apply promotes a complete node plan only after acknowledgement and an upstream probe supplied by the caller.
// A failed first deployment restores an empty route set. A failed restore is reported alongside the original error.
func (c *Control) Apply(ctx context.Context, plan []Deployment, probe func(context.Context) error) error {
	if _, ok := ctx.Deadline(); !ok || probe == nil {
		return errors.New("gateway publication requires a deadline and probe")
	}
	if !c.publish.TryLock() {
		return errors.New("gateway publication already running")
	}
	defer c.publish.Unlock()
	plan = slices.Clone(plan)
	graph, err := snapshot(rand.Text(), c.bind, plan)
	if err != nil {
		return err
	}
	if err = c.push(ctx, graph, probe); err == nil {
		c.verified = plan
		return nil
	}
	// Cancellation of the triggering request cannot cancel recovery of a previously working gateway.
	restore, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	previous, restoreErr := snapshot(rand.Text(), c.bind, c.verified)
	if restoreErr == nil {
		restoreErr = c.push(restore, previous, nil)
	}
	if restoreErr != nil {
		return errors.Join(err, fmt.Errorf("gateway recovery unconfirmed: %w", restoreErr))
	}
	return err
}
