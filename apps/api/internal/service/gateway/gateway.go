// Package gateway serves sub-apps on their own subdomains: the sign-in handshake, the app session cookie,
// static files of the live release, the reverse proxy to server app containers and per-hour traffic counters.
package gateway

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	subapp_service "github.com/devin/oh-my-workbench/api/internal/service/subapp"
)

const (
	codeTTL    = 60 * time.Second
	sessionTTL = 12 * time.Hour
	// cacheTTL bounds how long another API process may serve an app's previous state.
	cacheTTL      = 15 * time.Second
	flushInterval = 30 * time.Second
	callbackPath  = "/__omw/callback"
	envPath       = "/__omw/env.js"
)

// Options configures the gateway.
type Options struct {
	// WorkbenchOrigin is the main site, e.g. https://workbench.example.net; visitors without an app session are sent there.
	WorkbenchOrigin string
	Secure          bool
}

// Gateway routes requests whose Host is <slug>.<domain>.
type Gateway struct {
	key    signingKey
	repo   *repository.Store
	apps   *subapp_service.Service
	opts   Options
	suffix string
	cookie string

	routesChanged chan struct{}
	mu            sync.Mutex
	cache         map[string]cached
	revision      uint64
	traffic       map[trafficKey]*repository.SubAppTraffic
}

// cached is an app's serving state; live is nil when the app has no live deployment.
type cached struct {
	app     repository.SubApp
	live    *liveApp
	loaded  time.Time
	missing bool
}

type liveApp struct {
	deploymentID int64
	dir          string
	manifest     subapp_domain.Manifest
	envJS        []byte
}

type trafficKey struct {
	app    int64
	bucket time.Time
}

// New creates the gateway; it is inactive when the service has no subdomain parent configured.
func New(ctx context.Context, repo *repository.Store, apps *subapp_service.Service, opts Options) (*Gateway, error) {
	g := &Gateway{routesChanged: make(chan struct{}, 1), repo: repo, apps: apps, opts: opts, cache: map[string]cached{}, traffic: map[trafficKey]*repository.SubAppTraffic{}}
	if apps.Domain() != "" {
		key, err := loadSigningKey(ctx, &repo.SystemSetting)
		if err != nil {
			return nil, err
		}
		g.key = key
		g.suffix = "." + strings.ToLower(apps.Domain())
	}
	// The __Host- prefix pins the cookie to this exact host over HTTPS, so a sibling app cannot overwrite it.
	g.cookie = subapp_domain.AppCookie
	if opts.Secure {
		g.cookie = subapp_domain.SecureAppCookie
	}
	apps.OnChange(g.invalidate)
	return g, nil
}

// ResponseWriter exposes the final HTTP status without wrapping away streaming support.
type ResponseWriter interface {
	http.ResponseWriter
	Status() int
}

// ServeApp handles a subdomain request and returns false for a workbench host.
func (g *Gateway) ServeApp(w ResponseWriter, r *http.Request) bool {
	slug, ok := g.slug(r.Host)
	if !ok {
		return false
	}
	started := time.Now()
	if appID := g.serve(w, r, slug); appID > 0 {
		g.count(appID, w.Status(), time.Since(started))
	}
	return true
}

// slug extracts the app label from a Host header.
func (g *Gateway) slug(host string) (string, bool) {
	if g.suffix == "" {
		return "", false
	}
	host = strings.ToLower(host)
	label, found := strings.CutSuffix(host, g.suffix)
	if !found || !subapp_domain.SlugPattern.MatchString(label) {
		return "", false
	}
	return label, true
}

// serve answers one request and returns the app ID when the request reached an existing app.
func (g *Gateway) serve(w http.ResponseWriter, r *http.Request, slug string) int64 {
	ctx := r.Context()
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
	expected := r.Header.Get(subapp_domain.WebDeploymentHeader)
	state, err := g.state(ctx, slug, expected != "")
	if err != nil {
		slog.Error("gateway: failed to load app", "slug", slug, "error", err)
		page(w, http.StatusServiceUnavailable, "网关暂不可用，请稍后重试")
		return 0
	}
	if state.missing {
		page(w, http.StatusNotFound, "应用不存在")
		return 0
	}
	// A stale route must not dispatch to a successor deployment, even when the slug is reused.
	if expected != "" {
		if state.app.Stopped || state.live == nil || state.live.manifest.Runtime != subapp_domain.RuntimeStatic || expected != strconv.FormatInt(state.live.deploymentID, 10) {
			page(w, http.StatusServiceUnavailable, "应用路由已变化")
			return 0
		}
		w.Header().Set(subapp_domain.WebDeploymentHeader, expected)
	}
	if r.URL.Path == subapp_domain.JWKSPath {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			page(w, http.StatusMethodNotAllowed, "不支持的请求方式")
			return 0
		}
		w.Header().Set("Content-Type", "application/jwk-set+json")
		w.Header().Set("Cache-Control", "public, max-age=60")
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodGet {
			_, _ = w.Write(g.key.jwks)
		}
		return 0
	}
	// Reserved paths must never reach an application, including via a static SPA fallback.
	route := subapp_domain.PublicPath(r.URL.Path)
	if route == subapp_domain.RouteDenied && state.live != nil && state.live.manifest.Runtime == subapp_domain.RuntimeStatic && state.live.manifest.Components == nil {
		route = subapp_domain.LegacyStaticPath(r.URL.Path)
	}
	if route == subapp_domain.RouteDenied || (route == subapp_domain.RoutePlatform && r.URL.Path != callbackPath && r.URL.Path != envPath) {
		page(w, http.StatusNotFound, "页面不存在")
		return 0
	}
	if r.URL.Path == callbackPath {
		g.callback(w, r, state.app)
		return 0
	}
	viewer, err := g.authorized(ctx, r, state.app.ID)
	if err != nil {
		if !errors.Is(err, auth_domain.ErrUnauthorized) {
			page(w, http.StatusServiceUnavailable, "暂时无法验证应用会话")
			return 0
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			page(w, http.StatusUnauthorized, "请先登录工作台")
			return 0
		}
		http.Redirect(w, r, g.loginURL(slug, r), http.StatusFound)
		return 0
	}
	switch {
	case state.live == nil:
		page(w, http.StatusServiceUnavailable, "应用尚未部署")
	case state.app.Stopped:
		page(w, http.StatusServiceUnavailable, "应用已停用")
	case state.live.manifest.Components != nil:
		page(w, http.StatusServiceUnavailable, "组件包尚未开放访问")
	case state.live.manifest.Runtime == subapp_domain.RuntimeDeno && (r.URL.Path == envPath || (state.live.manifest.HealthCheckPath != "/" && r.URL.Path == state.live.manifest.HealthCheckPath)):
		page(w, http.StatusNotFound, "页面不存在")
	case state.live.manifest.Runtime == subapp_domain.RuntimeDeno:
		g.proxy(w, r, state.app.ID, state.live.deploymentID, viewer)
	case r.Method != http.MethodGet && r.Method != http.MethodHead:
		page(w, http.StatusMethodNotAllowed, "静态应用只接受 GET 请求")
	case r.URL.Path == envPath:
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		// Subdomain requests match no gin route, so gin presets 404; every branch must set its status.
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(state.live.envJS)
	default:
		g.serveFile(w, r, state.live)
	}
	return state.app.ID
}

// serveFile streams a file of the live release; HTML is revalidated so a new deployment shows at once.
func (g *Gateway) serveFile(w http.ResponseWriter, r *http.Request, live *liveApp) {
	file := subapp_service.ResolveStatic(live.dir, live.manifest, r.URL.Path)
	if file == "" {
		page(w, http.StatusNotFound, "页面不存在")
		return
	}
	f, err := os.Open(file)
	if err != nil {
		page(w, http.StatusNotFound, "页面不存在")
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		page(w, http.StatusInternalServerError, "读取文件失败")
		return
	}
	if strings.HasSuffix(file, ".html") {
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeContent(w, r, info.Name(), info.ModTime(), f)
}

// Authorize issues a one-time code for a signed-in user and returns the app URL that redeems it.
func (g *Gateway) Authorize(ctx context.Context, userID int64, sessionDigest, slug, returnPath string) (string, error) {
	if g.suffix == "" || g.opts.WorkbenchOrigin == "" {
		return "", subapp_domain.ErrGatewayDisabled
	}
	app, err := g.repo.SubApp.AppBySlug(ctx, slug)
	if err != nil {
		return "", err
	}
	user, err := g.repo.User.GetByID(ctx, userID)
	if err != nil {
		return "", err
	}
	code, err := randomToken()
	if err != nil {
		return "", err
	}
	session := repository.SubAppSession{SessionDigest: sessionDigest, UserID: userID, AppID: app.ID, Version: int(user.SessionVersion)}
	if err := g.repo.SubApp.SaveAuthCode(ctx, code, session, codeTTL); err != nil {
		return "", err
	}
	query := url.Values{"code": {code}, "return": {safeReturn(returnPath)}}
	return g.apps.Scheme() + "://" + app.Slug + g.suffix + callbackPath + "?" + query.Encode(), nil
}

// callback redeems a handshake code and sets the app session cookie for this host only.
func (g *Gateway) callback(w http.ResponseWriter, r *http.Request, app repository.SubApp) {
	session, err := g.repo.SubApp.TakeAuthCode(r.Context(), r.URL.Query().Get("code"))
	if err != nil || session.AppID != app.ID {
		page(w, http.StatusForbidden, "授权码无效或已过期，请从工作台重新打开应用")
		return
	}
	token, err := randomToken()
	if err != nil {
		page(w, http.StatusInternalServerError, "无法创建会话")
		return
	}
	if err := g.repo.SubApp.SaveAppSession(r.Context(), digest(token), session, sessionTTL); err != nil {
		page(w, http.StatusServiceUnavailable, "无法创建会话")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: g.cookie, Value: token, Path: "/", MaxAge: int(sessionTTL.Seconds()),
		HttpOnly: true, Secure: g.opts.Secure, SameSite: http.SameSiteLaxMode,
	})
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, safeReturn(r.URL.Query().Get("return")), http.StatusSeeOther)
}

// loginURL preserves the original application path through the main-site handshake.
func (g *Gateway) loginURL(slug string, r *http.Request) string {
	return strings.TrimSuffix(g.opts.WorkbenchOrigin, "/") + "/apps/open?" + url.Values{"app": {slug}, "return": {r.URL.RequestURI()}}.Encode()
}

// authorized distinguishes a revoked login from an unavailable session store so outages never start a login loop.
func (g *Gateway) authorized(ctx context.Context, r *http.Request, appID int64) (repository.User, error) {
	cookie, err := r.Cookie(g.cookie)
	if err != nil || cookie.Value == "" {
		return repository.User{}, auth_domain.ErrUnauthorized
	}
	session, err := g.repo.SubApp.AppSession(ctx, digest(cookie.Value))
	if errors.Is(err, subapp_domain.ErrCodeExpired) {
		return repository.User{}, auth_domain.ErrUnauthorized
	}
	if err != nil {
		return repository.User{}, err
	}
	if session.AppID != appID {
		return repository.User{}, auth_domain.ErrUnauthorized
	}
	parent, err := g.repo.AuthSession.SessionByDigest(ctx, session.SessionDigest)
	if err != nil {
		return repository.User{}, err
	}
	if parent.ID != session.UserID || int(parent.Version) != session.Version {
		return repository.User{}, auth_domain.ErrUnauthorized
	}
	user, err := g.repo.User.GetByID(ctx, session.UserID)
	if err != nil {
		return repository.User{}, err
	}
	if user.Status != auth_domain.UserStatusActive || int(user.SessionVersion) != session.Version {
		return repository.User{}, auth_domain.ErrUnauthorized
	}
	return user, nil
}

// Signed user headers must go directly to the selected container, bypassing process-wide HTTP proxies.
var upstreamTransport = &http.Transport{
	DialContext:     (&net.Dialer{Timeout: 30 * time.Second}).DialContext,
	MaxIdleConns:    100,
	IdleConnTimeout: 90 * time.Second,
}

// proxy signs the active deployment after wake-up and forwards directly, retaining legacy identity fields.
func (g *Gateway) proxy(w http.ResponseWriter, r *http.Request, appID, deploymentID int64, viewer repository.User) {
	if !g.allowedOrigin(r) {
		page(w, http.StatusForbidden, "请求来源无效")
		return
	}
	lease, err := g.apps.Upstream(r.Context(), appID, deploymentID)
	if errors.Is(err, subapp_domain.ErrDraining) {
		page(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	if err != nil {
		slog.Warn("gateway: app container unavailable", "app", appID, "error", err)
		page(w, http.StatusBadGateway, "应用启动失败，请在工作台查看部署和日志")
		return
	}
	failed := false
	defer func() {
		lease.Release()
		if failed {
			g.apps.Forget(appID, lease.Address)
		}
	}()
	// A user may have logged out during the readiness wait. Warm requests already have a fresh session.
	if lease.Cold {
		viewer, err = g.authorized(r.Context(), r, appID)
		if errors.Is(err, auth_domain.ErrUnauthorized) {
			page(w, http.StatusUnauthorized, "请先登录工作台")
			return
		}
		if err != nil {
			page(w, http.StatusServiceUnavailable, "暂时无法验证应用会话")
			return
		}
	}
	target, err := url.Parse(lease.Address)
	if err != nil {
		page(w, http.StatusBadGateway, "应用地址无效")
		return
	}
	headers, err := g.browserHeaders(r, appID, deploymentID, viewer)
	if err != nil {
		page(w, http.StatusServiceUnavailable, "应用身份或部署暂不可用")
		return
	}
	reverse := &httputil.ReverseProxy{
		Transport: upstreamTransport,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.Host = pr.In.Host
			pr.SetXForwarded()
			for key := range pr.Out.Header {
				if strings.HasPrefix(strings.ToLower(key), "x-omw-") {
					delete(pr.Out.Header, key)
				}
			}
			pr.Out.Header.Del("Cookie")
			for key, values := range headers {
				pr.Out.Header[key] = values
			}
		},
		// Only host-local application cookies may return through the gateway.
		ModifyResponse: func(resp *http.Response) error {
			cookies := resp.Cookies()
			resp.Header.Del("Set-Cookie")
			for _, cookie := range cookies {
				if sessionCookie(cookie.Name) {
					continue
				}
				cookie.Domain = ""
				resp.Header.Add("Set-Cookie", cookie.String())
			}
			return nil
		},
		// Stream server-sent events and long responses as they are written.
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if r.Context().Err() != nil {
				return
			}
			// A container that stopped answering is dropped; the next request starts a new one.
			slog.Warn("gateway: app container did not answer", "app", appID, "error", err)
			failed = true
			page(w, http.StatusBadGateway, "应用暂时无法响应，请稍后重试")
		},
	}
	reverse.ServeHTTP(w, r)
}

// state bypasses cached pointers for pinned Envoy requests. A concurrent change forces a fresh read
// so an older in-flight lookup cannot put an invalidated route back into the cache.
func (g *Gateway) state(ctx context.Context, slug string, pinned bool) (cached, error) {
	for {
		g.mu.Lock()
		revision := g.revision
		entry, ok := g.cache[slug]
		g.mu.Unlock()
		if !pinned && ok && time.Since(entry.loaded) < cacheTTL {
			return entry, nil
		}
		entry = cached{loaded: time.Now()}
		app, err := g.repo.SubApp.AppBySlug(ctx, slug)
		if errors.Is(err, subapp_domain.ErrNotFound) {
			entry.missing = true
		} else if err != nil {
			return entry, err
		} else {
			entry.app = app
			if app.CurrentDeploymentID != nil {
				if entry.live, err = g.loadLive(ctx, app.ID); err != nil {
					return entry, err
				}
			}
		}
		g.mu.Lock()
		if g.revision == revision {
			g.cache[slug] = entry
			g.mu.Unlock()
			return entry, nil
		}
		g.mu.Unlock()
	}
}

// loadLive reads the live release and renders the build-time variables a static page can read.
func (g *Gateway) loadLive(ctx context.Context, appID int64) (*liveApp, error) {
	items, err := g.repo.SubApp.Live(ctx, appID)
	if err != nil || len(items) == 0 {
		return nil, err
	}
	item := items[0]
	live := &liveApp{deploymentID: item.Deployment.ID, dir: g.apps.ReleaseDir(appID, item.Release.Digest)}
	if err := json.Unmarshal(item.Release.Manifest, &live.manifest); err != nil {
		return nil, err
	}
	var env []struct {
		Key    string `json:"key"`
		Stage  string `json:"stage"`
		Secret bool   `json:"secret"`
		Value  string `json:"value"`
	}
	if err := json.Unmarshal(item.Config.Env, &env); err != nil {
		return nil, err
	}
	public := map[string]string{}
	for _, v := range env {
		// Only build-time values are meant for the browser; secrets are never written here.
		if v.Stage == subapp_domain.StageBuild && !v.Secret {
			public[v.Key] = v.Value
		}
	}
	encoded, err := json.Marshal(public)
	if err != nil {
		return nil, err
	}
	live.envJS = fmt.Appendf(nil, "window.__OMW_ENV__ = Object.freeze(%s);\n", encoded)
	return live, nil
}

// invalidate drops an app's cached state after a deployment, stop, start or delete.
func (g *Gateway) invalidate(appID int64) {
	select {
	case g.routesChanged <- struct{}{}:
	default:
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.revision++
	for slug, entry := range g.cache {
		if entry.app.ID == appID || entry.missing {
			delete(g.cache, slug)
		}
	}
}

// count adds one request to the app's current hourly bucket.
func (g *Gateway) count(appID int64, status int, elapsed time.Duration) {
	key := trafficKey{app: appID, bucket: time.Now().UTC().Truncate(time.Hour)}
	ms := elapsed.Milliseconds()
	g.mu.Lock()
	defer g.mu.Unlock()
	row, ok := g.traffic[key]
	if !ok {
		row = &repository.SubAppTraffic{AppID: appID, Bucket: key.bucket}
		g.traffic[key] = row
	}
	row.Requests++
	row.LatencyMsSum += ms
	row.LatencyMsMax = max(row.LatencyMsMax, int(ms))
	switch {
	case status >= 500:
		row.ServerErrors++
	case status >= 400:
		row.ClientErrors++
	}
}

// RunFlush writes traffic counters every flushInterval and once more when ctx ends.
func (g *Gateway) RunFlush(ctx context.Context) {
	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			g.flush(context.Background())
			return
		case <-ticker.C:
			g.flush(ctx)
		}
	}
}

// flush moves the counters to the database; a failed write puts them back for the next round.
func (g *Gateway) flush(ctx context.Context) {
	g.mu.Lock()
	pending := g.traffic
	g.traffic = map[trafficKey]*repository.SubAppTraffic{}
	g.mu.Unlock()
	rows := make([]repository.SubAppTraffic, 0, len(pending))
	for _, row := range pending {
		rows = append(rows, *row)
	}
	if err := g.repo.SubApp.AddTraffic(ctx, rows); err != nil {
		slog.Warn("gateway: failed to flush traffic", "error", err)
		g.mu.Lock()
		for key, row := range pending {
			if current, ok := g.traffic[key]; ok {
				current.Requests += row.Requests
				current.ClientErrors += row.ClientErrors
				current.ServerErrors += row.ServerErrors
				current.LatencyMsSum += row.LatencyMsSum
				current.LatencyMsMax = max(current.LatencyMsMax, row.LatencyMsMax)
			} else {
				g.traffic[key] = row
			}
		}
		g.mu.Unlock()
	}
}

// safeReturn keeps a return target on the same host: a path that starts with exactly one slash.
func safeReturn(target string) string {
	if !strings.HasPrefix(target, "/") || strings.HasPrefix(target, "//") || strings.HasPrefix(target, "/\\") {
		return "/"
	}
	return target
}

func randomToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func digest(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// page writes a minimal HTML message page.
func page(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	text := html.EscapeString(message)
	_, _ = fmt.Fprintf(w, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>%s</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#404040"><p>%s</p></body></html>`, text, text)
}
