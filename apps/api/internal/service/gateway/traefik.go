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
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

const nodeName = "omw-apps"

type routeProbe struct {
	token string
	route appgateway.Deployment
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
	confirmed, publishErr := g.control.Apply(deadline, g.opts.ControlAddress, g.opts.RouteDir, plan, previous, func(ctx context.Context, snapshot *appgateway.Snapshot, routes []appgateway.Deployment) error {
		// The first probe may race a cold application running its database migrations.
		var last error
		for tries := 0; tries < 35; tries++ {
			last = snapshot.Verify(ctx, g.internal)
			if last == nil {
				last = g.probeRoutes(ctx, snapshot.Version, routes, attempt.Scope)
			}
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
	err = g.repo.SubApp.ConfirmRoutes(save, attempt, repository.RouteProof{Bindings: bindings, Version: confirmed.Version, Recovered: publishErr != nil})
	return confirmed.Version, errors.Join(publishErr, err)
}

// Probe validates a deployed upstream through Traefik without a user session.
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
			paths = append(paths, d.HealthPath)
		}
		for _, path := range paths {
			// The manifest reserves a distinct non-root path for the private health probe.
			health := path != "/"
			listener := g.listener
			if health {
				listener = g.internal
			}
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+listener+path, nil)
			if err != nil {
				return err
			}
			req.Host = host
			p := &routeProbe{token: rand.Text(), route: d}
			g.probe.Store(p)
			req.Header.Set(appgateway.ProbeHeader, p.token)
			res, err := client.Do(req)
			if err != nil {
				if health {
					reason := "网关请求失败，请检查内部监听地址与路由"
					if errors.Is(err, context.DeadlineExceeded) {
						reason = "请求超时，请检查服务启动耗时与健康检查响应"
					}
					return errors.Join(&subapp_domain.ProbeError{Host: host, Path: path, Reason: reason}, err)
				}
				return err
			}
			res.Body.Close()
			if health {
				pending := g.probe.Load() != nil
				if pending || res.StatusCode < 200 || res.StatusCode >= 300 {
					reason := "服务未返回 2xx，请检查健康检查处理逻辑及依赖状态"
					switch {
					case pending:
						reason = "网关未确认探测路由，请检查内部路由配置"
					case res.StatusCode == http.StatusNotFound:
						reason = "路径不存在，请核对应用声明的健康检查路径"
					case res.StatusCode == http.StatusBadGateway || res.StatusCode == http.StatusGatewayTimeout:
						reason = "上游不可用，请检查进程启动日志、监听端口与启动耗时"
					}
					return &subapp_domain.ProbeError{Host: host, Path: path, Status: res.StatusCode, Reason: reason}
				}
				continue
			}
			ok := res.StatusCode == http.StatusNotFound
			if serving {
				pin := subapp_domain.WebDeploymentHeader
				if d.Wake {
					pin = subapp_domain.WakeDeploymentHeader
				}
				ok = res.StatusCode == http.StatusNoContent && res.Header.Get(pin) == strconv.FormatInt(d.DeploymentID, 10) &&
					(version == "" || res.Header.Get(appgateway.RouteVersionHeader) == version)
			}
			if !ok {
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
			if g.control.Drained(d) {
				return nil
			}
		}
	}
}

// Idle permits only direct API instances with an uninterrupted activity history to sleep.
func (g *Gateway) Idle(d appgateway.Deployment) bool {
	return !d.Web && d.Endpoint.IsValid() && g.control.Idle(d)
}

// wake authenticates before allocating resources and forwards the untouched request through Traefik exactly once.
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

// RunTraefik serves the private ForwardAuth endpoint and rebuilds the file provider on startup.
func (g *Gateway) RunTraefik(ctx context.Context) error {
	if err := os.MkdirAll(g.opts.RouteDir, 0700); err != nil {
		return err
	}
	ln, err := net.Listen("tcp4", net.JoinHostPort(g.opts.ControlHost, appgateway.ControlPort))
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: http.HandlerFunc(g.forwardAuth), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln); cancel() }()
	stop := context.AfterFunc(ctx, func() { srv.Close() })
	defer stop()
	g.apps.AttachGateway(ctx, g, g.key.jwks)
	tick := time.NewTicker(3 * time.Second)
	defer tick.Stop()
	for force := true; ctx.Err() == nil; force = false {
		if err := g.apps.Reconcile(ctx, force); err != nil && ctx.Err() == nil {
			slog.Error("gateway reconciliation failed", "error", err)
		} else if err := g.control.Refresh(ctx, g.opts.RouteDir, g.internal); err != nil && ctx.Err() == nil {
			slog.Warn("gateway snapshot verification failed, retrying", "error", err)
		}
		select {
		case <-ctx.Done():
		case <-tick.C:
		}
	}
	if err := <-done; !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

type browserTicket struct {
	route       appgateway.Deployment
	method, uri string
	headers     http.Header
}

// forwardAuth accepts one dispatch for the exact route Traefik selected. No user session
// cookie is sent to the private listener, including on failed or stale requests.
func (g *Gateway) forwardAuth(w http.ResponseWriter, r *http.Request) {
	key, ok := strings.CutPrefix(r.URL.Path, "/check/")
	d, found := g.control.Binding(key)
	if !ok || !found || r.Header.Get("X-Forwarded-Host") != d.Host {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	method, uri := r.Header.Get("X-Forwarded-Method"), r.Header.Get("X-Forwarded-Uri")
	var headers http.Header
	if token := r.Header.Get(appgateway.ProbeHeader); token != "" {
		p := g.probe.Load()
		if p != nil && p.token == token && p.route.InstanceID == d.InstanceID && p.route.DeploymentID == d.DeploymentID && method == http.MethodGet && uri == d.HealthPath && g.probe.CompareAndSwap(p, nil) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
	} else if token := r.Header.Get(subapp_domain.ActionTicketHeader); token != "" {
		target, err := url.ParseRequestURI(uri)
		if err != nil {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		r.Host, r.Method, r.URL = d.Host, method, target
		var code int
		headers, code, err = g.authorizeAction(r, d.AppID, d.DeploymentID, d.InstanceID, d.Endpoint.String())
		if err != nil || code != http.StatusOK {
			w.WriteHeader(code)
			return
		}
	} else if value, ok := g.dispatch.LoadAndDelete(r.Header.Get(appgateway.TicketHeader)); ok {
		ticket := value.(browserTicket)
		if ticket.route.AppID == d.AppID && ticket.route.DeploymentID == d.DeploymentID &&
			ticket.route.InstanceID == d.InstanceID && ticket.route.Endpoint == d.Endpoint &&
			ticket.method == method && ticket.uri == uri {
			headers = ticket.headers
		}
	}
	if headers == nil {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	for k, v := range headers {
		if k != "Cookie" {
			w.Header()[k] = v
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// proxy owns the full request lifetime, including uploads and streams. An admission
// callback alone cannot prove an instance is safe to stop.
func (g *Gateway) proxy(w http.ResponseWriter, r *http.Request, state cached, viewer repository.User) {
	d, end := g.control.Begin(r.Host, state.live.deploymentID, "")
	if end == nil {
		page(w, http.StatusServiceUnavailable, "应用路由正在切换")
		return
	}
	defer end()
	if _, err := g.apps.VerifyInstance(r.Context(), d.AppID, d.DeploymentID, d.InstanceID, d.Endpoint.String()); err != nil {
		page(w, http.StatusServiceUnavailable, "应用实例不可用")
		return
	}
	headers, err := g.browserHeaders(r, d.AppID, d.DeploymentID, viewer)
	if err != nil {
		page(w, http.StatusServiceUnavailable, "应用路由已变化")
		return
	}
	ticket := rand.Text()
	g.dispatch.Store(ticket, browserTicket{route: d, method: r.Method, uri: r.URL.RequestURI(), headers: headers})
	defer g.dispatch.Delete(ticket)
	proxy := httputil.ReverseProxy{Rewrite: func(p *httputil.ProxyRequest) {
		p.Out.URL.Scheme = "http"
		p.Out.URL.Host = g.internal
		p.Out.Host = d.Host
		for k := range p.Out.Header {
			if strings.HasPrefix(strings.ToLower(k), "x-omw-") {
				p.Out.Header.Del(k)
			}
		}
		p.Out.Header.Del("Cookie")
		if cookies := headers.Get("Cookie"); cookies != "" {
			p.Out.Header.Set("Cookie", cookies)
		}
		p.Out.Header.Set(appgateway.TicketHeader, ticket)
	}}
	proxy.ServeHTTP(w, r)
}
