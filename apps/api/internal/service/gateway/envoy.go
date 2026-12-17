package gateway

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"

	"google.golang.org/grpc"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

const (
	nodeName = "omw-apps"
)

// RunEnvoy starts the private control plane and reconciles it until shutdown or a server failure.
func (g *Gateway) RunEnvoy(ctx context.Context) error {
	ln, err := net.Listen("tcp4", net.JoinHostPort(g.opts.ControlHost, "19090"))
	if err != nil {
		return err
	}
	defer ln.Close()
	rpc := grpc.NewServer()
	bind, err := net.ResolveTCPAddr("tcp4", net.JoinHostPort(g.opts.EnvoyBind, "19091"))
	if err != nil {
		return err
	}
	if !bind.IP.IsPrivate() && !bind.IP.IsLoopback() {
		return errors.New("gateway requires a private address")
	}
	ctl, err := appgateway.Register(ctx, rpc, nodeName, netip.AddrPortFrom(bind.AddrPort().Addr().Unmap(), 19091), g)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stopped := make(chan error, 1)
	go func() {
		stopped <- rpc.Serve(ln)
		cancel()
	}()
	g.control = ctl
	g.apps.AttachGateway(ctx, g, g.key.jwks)
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	force := true
	for ctx.Err() == nil {
		if err := g.apps.Reconcile(ctx, force); err != nil && ctx.Err() == nil {
			slog.Error("gateway reconciliation failed", "error", err)
		}
		select {
		case <-ctx.Done():
		case <-ctl.Disconnected():
			force = true
		case <-ticker.C:
			force = false
		}
	}
	rpc.Stop()
	return <-stopped
}

type routeProbe struct {
	token string
	route appgateway.Deployment
}

// AuthorizeRoute checks the actual launch before signing a browser identity. A one-use internal
// GET may probe the candidate health path before the database admits browser traffic.
func (g *Gateway) AuthorizeRoute(r *http.Request, appID, depID int64, instance, endpoint string) (http.Header, int, error) {
	if r.URL.Path == subapp_domain.ActionPrefix || strings.HasPrefix(r.URL.Path, subapp_domain.ActionPrefix+"/") {
		return g.authorizeAction(r, appID, depID, instance, endpoint)
	}
	if token := r.Header.Get(appgateway.ProbeHeader); token != "" {
		p := g.probe.Load()
		if p != nil && token == p.token && r.Method == http.MethodGet &&
			p.route.Host == r.Host && p.route.HealthPath == r.URL.Path &&
			p.route.AppID == appID && p.route.DeploymentID == depID &&
			p.route.InstanceID == instance && p.route.Endpoint.String() == endpoint &&
			g.probe.CompareAndSwap(p, nil) {
			return nil, http.StatusOK, nil
		}
		return nil, http.StatusForbidden, nil
	}
	if _, err := g.apps.VerifyInstance(r.Context(), appID, depID, instance, endpoint); err != nil {
		return nil, http.StatusServiceUnavailable, err
	}
	return g.CheckUpstream(r, appID, depID)
}

// routeBindings persists only serving identities. Endpoints must always be rediscovered on restart.
func routeBindings(plan []appgateway.Deployment) map[string]repository.RouteBinding {
	bindings := map[string]repository.RouteBinding{}
	for _, d := range plan {
		if d.Serving {
			bindings[d.Host] = repository.RouteBinding{AppID: d.AppID, DeploymentID: d.DeploymentID, InstanceID: d.InstanceID, Wake: d.Wake}
		}
	}
	return bindings
}

// Apply journals the union of old and new hosts so withdrawals need positive proof too.
func (g *Gateway) Apply(ctx context.Context, plan, previous []appgateway.Deployment) (string, error) {
	bindings := routeBindings(plan)
	attempt, err := g.repo.SubApp.BeginRoutes(ctx, nodeName, rand.Text(), bindings)
	if err != nil {
		return "", err
	}
	deadline, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	confirmed, publishErr := g.control.Apply(deadline, plan, previous, func(ctx context.Context, version string, routes []appgateway.Deployment) error {
		// The first probe may race a cold application running its database migrations.
		var last error
		for tries := 0; tries < 15; tries++ {
			last = g.probeRoutes(ctx, version, routes, attempt.Scope)
			if last == nil {
				return nil
			}
			select {
			case <-ctx.Done():
				return errors.Join(last, ctx.Err())
			case <-time.After(250 * time.Millisecond):
			}
		}
		return last
	})
	if confirmed == nil {
		return "", publishErr
	}
	if publishErr != nil {
		bindings = routeBindings(previous)
	}
	save, finish := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer finish()
	err = g.repo.SubApp.ConfirmRoutes(save, attempt, repository.RouteProof{Bindings: bindings, Version: confirmed.Version, Stream: confirmed.Stream, Nonces: confirmed.Nonces, Recovered: publishErr != nil})
	return confirmed.Version, errors.Join(publishErr, err)
}

// Probe validates a deployed upstream through Envoy without a user session.
func (g *Gateway) Probe(ctx context.Context, d appgateway.Deployment) error {
	return g.probeRoutes(ctx, "", []appgateway.Deployment{d}, routeBindings([]appgateway.Deployment{d}))
}

// probeRoutes checks the selected listener, deployment pin and actual upstream response without browser credentials.
func (g *Gateway) probeRoutes(ctx context.Context, version string, plan []appgateway.Deployment, scope map[string]repository.RouteBinding) error {
	g.probing.Lock()
	defer g.probing.Unlock()
	client := http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer g.probe.Store(nil)
	active := map[string]appgateway.Deployment{}
	for _, d := range plan {
		if d.Serving {
			active[d.Host] = d
		}
	}
	if len(scope) == 0 {
		scope = map[string]repository.RouteBinding{"unassigned.invalid": {}}
	}
	for host := range scope {
		d, serving := active[host]
		paths := []string{"/"}
		if serving && !d.Wake && d.Endpoint.IsValid() {
			if !d.Web {
				paths = nil
			}
			paths = append(paths, d.HealthPath)
		}
		for _, path := range paths {
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+g.listener+path, nil)
			if err != nil {
				return err
			}
			req.Host = host
			p := &routeProbe{token: rand.Text(), route: d}
			g.probe.Store(p)
			req.Header.Set(appgateway.ProbeHeader, p.token)
			res, err := client.Do(req)
			if err != nil {
				if serving && !d.Wake && path == d.HealthPath {
					return errors.Join(subapp_domain.ErrHealthCheck, err)
				}
				return err
			}
			res.Body.Close()
			ok := res.StatusCode == http.StatusNotFound
			if serving {
				if !d.Wake && path == d.HealthPath {
					ok = g.probe.Load() == nil && res.StatusCode >= 200 && res.StatusCode < 300
				} else {
					pin := subapp_domain.WebDeploymentHeader
					if d.Wake {
						pin = subapp_domain.WakeDeploymentHeader
					}
					ok = res.StatusCode == http.StatusNoContent && res.Header.Get(pin) == strconv.FormatInt(d.DeploymentID, 10)
				}
			}
			if !ok || version != "" && res.Header.Get(appgateway.RouteVersionHeader) != version {
				if serving && path == d.HealthPath && !d.Wake {
					return subapp_domain.ErrHealthCheck
				}
				return fmt.Errorf("gateway: unexpected route for %s at %s (HTTP %d)", host, version, res.StatusCode)
			}
		}
	}
	return nil
}

// Drain requires a fresh, complete observation after traffic diversion.
func (g *Gateway) Drain(ctx context.Context, d appgateway.Deployment) error {
	timer := time.NewTimer(12 * time.Second)
	defer timer.Stop()
	ticker := time.NewTicker(200 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
			return appgateway.ErrActivityPending
		case <-ticker.C:
			if a, ok := g.control.Activity(d); ok && a.InFlight == 0 && a.Pending == 0 {
				return nil
			}
		}
	}
}

// Idle permits only direct API instances with an uninterrupted activity history to sleep.
func (g *Gateway) Idle(d appgateway.Deployment) bool {
	return !d.Web && d.Endpoint.IsValid() && g.control.Idle(d)
}

// wake authenticates before allocating resources and forwards the untouched request through Envoy exactly once.
func (g *Gateway) wake(w http.ResponseWriter, r *http.Request, state cached, pin string) {
	if !g.allowedOrigin(r) || r.Header.Get(wakeForwarded) != "" || pin != strconv.FormatInt(state.live.deploymentID, 10) || state.live.manifest.Components.Route(r.URL.Path) != subapp_domain.RouteAPI {
		page(w, http.StatusForbidden, "无法唤醒该应用")
		return
	}
	if err := g.apps.Wake(r.Context(), state.app.ID, state.live.deploymentID); err != nil {
		page(w, http.StatusServiceUnavailable, "应用暂时无法启动")
		return
	}
	r.Header.Del(subapp_domain.WakeDeploymentHeader)
	r.Header.Set(wakeForwarded, "1")
	proxy := httputil.NewSingleHostReverseProxy(&url.URL{Scheme: "http", Host: g.listener})
	proxy.Transport = &http.Transport{DisableKeepAlives: true}
	proxy.ServeHTTP(w, r)
}

const wakeForwarded = "X-Omw-Wake-Forwarded"
