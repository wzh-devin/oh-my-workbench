package sandbox

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"golang.org/x/sync/singleflight"
)

var safeIdentifierRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`)

// LeaseConfig controls idle reclamation and executor readiness on the API side.
type LeaseConfig struct {
	Socket                            string
	IdleTTL, GCInterval, ReadyTimeout time.Duration
}

type leaseEntry struct{ endpoint Endpoint }

// LeaseProvider manages workspace reuse and expiry without access to Docker.
type LeaseProvider struct {
	cfg         LeaseConfig
	relay       *http.Server
	baseURL     string
	deployments *protocol.Client[protocol.SandboxSpec]
	client      *http.Client
	mu          sync.RWMutex
	leases      map[string]*leaseEntry
	sf          singleflight.Group
}

// NewLeaseProvider binds lease operations to the shared sandbox runtime.
func NewLeaseProvider(cfg LeaseConfig) (*LeaseProvider, error) {
	if !filepath.IsAbs(cfg.Socket) {
		return nil, errors.New("sandbox: absolute deployer socket required")
	}
	if cfg.IdleTTL <= 0 {
		cfg.IdleTTL = 10 * time.Minute
	}
	if cfg.GCInterval <= 0 {
		cfg.GCInterval = time.Minute
	}
	if cfg.ReadyTimeout <= 0 {
		cfg.ReadyTimeout = 15 * time.Second
	}
	// Node tools and the API share a network namespace. Only the execution routes are
	// reachable here. The lifecycle socket stays private even to a holder of a lease.
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	transport := protocol.Transport(cfg.Socket)
	proxy := &httputil.ReverseProxy{Transport: transport, FlushInterval: -1, Rewrite: func(req *httputil.ProxyRequest) {
		req.Out.URL.Scheme, req.Out.URL.Host, req.Out.Host = "http", "deployer", "deployer"
		req.Out.URL.Path = protocol.Execution + req.In.URL.Path
	}}
	relay := &http.Server{ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/") || path.Clean(r.URL.Path) != r.URL.Path || r.URL.RawPath != "" || r.Header.Get("Upgrade") != "" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			http.Error(w, "invalid executor request", http.StatusBadRequest)
			return
		}
		proxy.ServeHTTP(w, r)
	})}
	go func() {
		defer transport.CloseIdleConnections()
		if err := relay.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("executor relay stopped", "error", err)
		}
	}()
	return &LeaseProvider{
		cfg: cfg, relay: relay, baseURL: "http://" + listener.Addr().String(),
		deployments: protocol.NewClient[protocol.SandboxSpec](cfg.Socket, protocol.Workspace),
		client:      &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		leases:      make(map[string]*leaseEntry)}, nil
}

// Acquire 获取或按需拉起工作区沙箱；并发请求由 singleflight 合并，避免重复建容器。
func (p *LeaseProvider) Acquire(ctx context.Context, opts AcquireOptions) (*Endpoint, error) {
	if !safeIdentifierRe.MatchString(opts.WorkspaceID) || !safeIdentifierRe.MatchString(opts.RootKey) {
		return nil, ErrInvalidWorkspace
	}

	// Hash effective resources so saving explicit defaults does not invalidate a live lease.
	raw, err := json.Marshal(opts.Environment.WithDefaults())
	if err != nil {
		return nil, err
	}
	environment := sha256.Sum256(raw)
	val, err, _ := p.sf.Do(opts.WorkspaceID, func() (any, error) {
		if ep, err := p.tryReuseLease(ctx, opts, environment); ep != nil || err != nil {
			return ep, err
		}
		return p.provision(ctx, opts, environment)
	})
	if err != nil {
		return nil, err
	}
	ep := val.(*Endpoint)
	if ep.environment != environment {
		return nil, errors.New("当前工作区已有其他执行环境，请先停止原实例")
	}
	if ep.Ref.RootKey != opts.RootKey {
		return nil, ErrInvalidWorkspace
	}
	copied := *ep
	return &copied, nil
}

// Active snapshots an existing lease without keeping idle workspaces alive during panel polling.
func (p *LeaseProvider) Active(workspaceID string) (Endpoint, bool) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if entry := p.leases[workspaceID]; entry != nil {
		return entry.endpoint, true
	}
	return Endpoint{}, false
}

// Touch 刷新工作区沙箱的最后活跃时间。
func (p *LeaseProvider) Touch(workspaceID string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if entry, ok := p.leases[workspaceID]; ok {
		entry.endpoint.LastActiveAt = time.Now()
	}
}

// Images reads the current approved image choices over the private control channel.
func (p *LeaseProvider) Images(ctx context.Context) (ImageCatalog, error) {
	result, err := p.deployments.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: protocol.Images})
	return ImageCatalog{Images: result.Images, Managed: append([]protocol.ImageGrant{}, result.Managed...)}, err
}

// Release retires the current generation on workspace archival or deletion.
func (p *LeaseProvider) Release(ctx context.Context, workspaceID string) error {
	return p.ReleaseInstance(ctx, workspaceID, "")
}

// ReleaseInstance checks the selected container under the same lock used for lease removal.
func (p *LeaseProvider) ReleaseInstance(ctx context.Context, workspaceID, container string) error {
	p.mu.Lock()
	entry, ok := p.leases[workspaceID]
	if ok && container != "" && entry.endpoint.ContainerID != container {
		p.mu.Unlock()
		return errors.New("sandbox generation changed")
	}
	if ok {
		delete(p.leases, workspaceID)
	}
	p.mu.Unlock()

	if !ok {
		return nil
	}
	return p.retire(ctx, entry.endpoint.Ref)
}

// retire requires the exact lease identity on both operations so late cleanup cannot affect a replacement.
func (p *LeaseProvider) retire(ctx context.Context, ref protocol.Ref) error {
	for _, op := range []protocol.Operation{protocol.Stop, protocol.Remove} {
		if _, err := p.deployments.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: op, Ref: ref}); err != nil {
			return err
		}
	}
	return nil
}

// ReapOrphans runs before the API starts accepting leases.
func (p *LeaseProvider) ReapOrphans(ctx context.Context) (int, error) {
	list, err := p.deployments.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: protocol.List})
	if err != nil {
		return 0, err
	}
	active := p.snapshotActiveContainerIDs()
	count := 0
	for _, ref := range list.Items {
		if _, ok := active[ref.Container]; ok {
			continue
		}
		if err := p.retire(ctx, ref); err != nil {
			return count, err
		}
		count++
	}
	return count, nil
}

// StartGC 周期性扫描并销毁超过 IdleTTL 未活跃的沙箱容器。
func (p *LeaseProvider) StartGC(ctx context.Context) {
	ticker := time.NewTicker(p.cfg.GCInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			p.collectIdle(ctx)
		}
	}
}

// Close 强制清理当前持有的全部活跃沙箱容器。
func (p *LeaseProvider) Close(ctx context.Context) error {
	p.mu.Lock()
	entries := make([]*leaseEntry, 0, len(p.leases))
	for id, entry := range p.leases {
		entries = append(entries, entry)
		delete(p.leases, id)
	}
	p.mu.Unlock()

	var firstErr error
	for _, entry := range entries {
		if err := p.retire(ctx, entry.endpoint.Ref); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return errors.Join(firstErr, p.relay.Close())
}

// tryReuseLease 检查已有租约是否健康；健康则续期返回，已失活则摘除旧租约。
func (p *LeaseProvider) tryReuseLease(ctx context.Context, opts AcquireOptions, environment [32]byte) (*Endpoint, error) {
	workspaceID := opts.WorkspaceID
	p.mu.RLock()
	entry, ok := p.leases[workspaceID]
	var ep Endpoint
	if ok {
		ep = entry.endpoint
	}
	p.mu.RUnlock()

	if !ok {
		return nil, nil
	}

	if ep.environment != environment {
		return nil, errors.New("当前工作区已有其他执行环境，请先停止原实例")
	}
	if ep.Ref.RootKey != opts.RootKey {
		return nil, ErrInvalidWorkspace
	}
	probeCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	// 检查容器是否健康
	if err := p.checkHealth(probeCtx, ep.BaseURL, ep.Token); err == nil {
		p.mu.Lock()
		defer p.mu.Unlock()
		cur := p.leases[workspaceID]
		if cur == nil || cur.endpoint.ContainerID != ep.ContainerID {
			return nil, nil
		}
		cur.endpoint.LastActiveAt = time.Now()
		ep = cur.endpoint
		return &ep, nil
	}

	if err := ctx.Err(); err != nil {
		return nil, err
	}
	// 容器不健康，不可达，需要清理失效的租约，并且回收残留的容器
	p.mu.Lock()
	if cur, exists := p.leases[workspaceID]; exists && cur.endpoint.ContainerID == ep.ContainerID {
		delete(p.leases, workspaceID)
	}
	p.mu.Unlock()

	cleanupCtx, cancelCleanup := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelCleanup()
	// 清理回收旧容器
	return nil, p.retire(cleanupCtx, ep.Ref)
}

// provision creates one generation and rolls it back on startup or authentication failure.
func (p *LeaseProvider) provision(ctx context.Context, opts AcquireOptions, environment [32]byte) (*Endpoint, error) {
	var secret [32]byte
	rand.Read(secret[:])
	spec := protocol.SandboxSpec{Environment: opts.Environment, Token: hex.EncodeToString(secret[:])}
	ref := protocol.Ref{WorkspaceID: opts.WorkspaceID, RootKey: opts.RootKey, Launch: rand.Text()}
	created, err := p.deployments.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: protocol.Create, Ref: ref, Spec: &spec})
	if err != nil {
		return nil, err
	}
	started, err := p.deployments.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: protocol.Start, Ref: created.Ref})
	if err == nil {
		if !started.Running || !started.Ready {
			err = ErrExecutorNotReady
		} else {
			err = p.waitUntilReady(ctx, p.baseURL, spec.Token)
		}
	}
	if err != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 8*time.Second)
		defer cancel()
		return nil, errors.Join(err, p.retire(cleanup, created.Ref))
	}
	now := time.Now()
	ep := Endpoint{Ref: started.Ref, WorkspaceID: opts.WorkspaceID, ContainerID: started.Container, environment: environment, BaseURL: p.baseURL, Token: spec.Token, CreatedAt: now, LastActiveAt: now}
	p.mu.Lock()
	p.leases[opts.WorkspaceID] = &leaseEntry{endpoint: ep}
	p.mu.Unlock()
	return &ep, nil
}

// waitUntilReady 等待启动加载完毕
func (p *LeaseProvider) waitUntilReady(ctx context.Context, baseURL, token string) error {
	readCtx, cancel := context.WithTimeout(ctx, p.cfg.ReadyTimeout)
	defer cancel()

	ticker := time.NewTicker(150 * time.Millisecond)
	defer ticker.Stop()

	var lastErr error
	for {
		probeCtx, probeCancel := context.WithTimeout(readCtx, 2*time.Second)
		lastErr = p.checkHealth(probeCtx, baseURL, token)
		probeCancel()
		if lastErr == nil {
			// 探针正常，证明容器加载就绪完成，则直接退出
			return nil
		}

		select {
		case <-readCtx.Done():
			return fmt.Errorf("%w:%v", ErrExecutorNotReady, lastErr)
		case <-ticker.C:
		}
	}
}

// checkHealth 检查容器健康性
func (p *LeaseProvider) checkHealth(ctx context.Context, baseURL, token string) error {
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodGet,
		strings.TrimRight(baseURL, "/")+"/healthz",
		nil,
	)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := p.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 512))

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("unexpected healthz status %d", resp.StatusCode)
	}
	return nil
}

// collectIdle rechecks the lease after probing the executor because an acquisition may race with GC.
func (p *LeaseProvider) collectIdle(ctx context.Context) {
	var candidates []Endpoint
	p.mu.RLock()
	for _, entry := range p.leases {
		if time.Since(entry.endpoint.LastActiveAt) >= p.cfg.IdleTTL {
			candidates = append(candidates, entry.endpoint)
		}
	}
	p.mu.RUnlock()
	for _, ep := range candidates {
		probe, cancel := context.WithTimeout(ctx, 2*time.Second)
		retained, probeErr := p.hasRetainedJobs(probe, ep)
		cancel()
		p.mu.Lock()
		cur := p.leases[ep.WorkspaceID]
		if cur == nil || cur.endpoint.ContainerID != ep.ContainerID || cur.endpoint.LastActiveAt != ep.LastActiveAt {
			p.mu.Unlock()
			continue
		}
		// Keep the lease while a live executor cannot report whether it owns a service.
		if probeErr != nil && time.Since(ep.LastActiveAt) < 10*time.Minute {
			p.mu.Unlock()
			continue
		}
		if probeErr != nil {
			healthCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
			p.mu.Unlock()
			alive := p.checkHealth(healthCtx, ep.BaseURL, ep.Token) == nil
			cancel()
			p.mu.Lock()
			cur = p.leases[ep.WorkspaceID]
			if alive || cur == nil || cur.endpoint != ep {
				p.mu.Unlock()
				continue
			}
		}
		if retained {
			cur.endpoint.LastActiveAt = time.Now()
			p.mu.Unlock()
			continue
		}
		delete(p.leases, ep.WorkspaceID)
		p.mu.Unlock()
		rmCtx, stop := context.WithTimeout(ctx, 10*time.Second)
		err := p.retire(rmCtx, ep.Ref)
		stop()
		if err != nil {
			slog.Warn("failed to remove idle sandbox container", "container_id", ep.ContainerID, "error", err)
		}
	}
}

// hasRetainedJobs reads the executor's bounded retention state before reclaiming an idle container.
func (p *LeaseProvider) hasRetainedJobs(ctx context.Context, ep Endpoint) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(ep.BaseURL, "/")+"/job-retention", nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bearer "+ep.Token)
	resp, err := p.client.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	var result struct {
		Data struct {
			Retained bool `json:"retained"`
		} `json:"data"`
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("retention status %d", resp.StatusCode)
	}
	err = json.NewDecoder(io.LimitReader(resp.Body, 1024)).Decode(&result)
	return result.Data.Retained, err
}

// snapshotActiveContainerIDs 存活容器ID集合
func (p *LeaseProvider) snapshotActiveContainerIDs() map[string]struct{} {
	p.mu.RLock()
	defer p.mu.RUnlock()
	out := make(map[string]struct{}, len(p.leases))
	for _, entry := range p.leases {
		out[entry.endpoint.ContainerID] = struct{}{}
	}
	return out
}
