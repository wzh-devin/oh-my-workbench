// Package gateway serves sub-apps on their own subdomains: the sign-in handshake, the app session cookie,
// static files of the live release, and per-hour traffic counters.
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
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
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
	ControlHost, ControlAddress, TraefikHost, RouteDir string
	// WorkbenchOrigin is the main site, e.g. https://workbench.example.net; visitors without an app session are sent there.
	WorkbenchOrigin string
	Secure          bool
}

// Gateway routes requests whose Host is <slug>.<domain>.
type Gateway struct {
	listener string
	probing  sync.Mutex
	tickets  sync.Map // one-use action tickets, removed at authorization or cancellation
	control  appgateway.Control
	internal string
	dispatch sync.Map
	probe    atomic.Pointer[routeProbe]
	key      signingKey
	repo     *repository.Store
	apps     *subapp_service.Service
	opts     Options
	suffix   string
	cookie   string

	mu       sync.Mutex
	cache    map[string]cached
	revision uint64
	traffic  map[trafficKey]*repository.SubAppTraffic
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

// New initializes browser identity and subscribes to deployment changes.
func New(ctx context.Context, repo *repository.Store, apps *subapp_service.Service, opts Options) (*Gateway, error) {
	if opts.TraefikHost == "" {
		opts.TraefikHost = "127.0.0.1"
	}
	if opts.ControlHost == "" {
		opts.ControlHost = "127.0.0.1"
	}
	if opts.ControlAddress == "" {
		opts.ControlAddress = opts.ControlHost
	}
	if opts.RouteDir == "" {
		opts.RouteDir = "data/traefik"
	}
	g := &Gateway{
		internal: opts.TraefikHost + ":" + appgateway.InternalPort,
		listener: opts.TraefikHost + ":" + appgateway.AppsPort,
		repo:     repo, apps: apps, opts: opts,
		cache: map[string]cached{}, traffic: map[trafficKey]*repository.SubAppTraffic{},
	}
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
		// A mismatched Host port must not turn a subdomain request into a main-site request.
		if r.Header.Get(subapp_domain.WebDeploymentHeader) != "" || r.Header.Get(subapp_domain.WakeDeploymentHeader) != "" {
			w.WriteHeader(http.StatusNotFound)
			return true
		}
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

// serve checks the route and session before dispatch, keeping embedded documents inside the workbench.
func (g *Gateway) serve(w http.ResponseWriter, r *http.Request, slug string) int64 {
	ctx := r.Context()
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
	framed := r.Header.Get("Sec-Fetch-Dest") == "iframe"
	if framed {
		w.Header().Add("Content-Security-Policy", "frame-ancestors 'self' "+g.opts.WorkbenchOrigin)
	}
	pin := subapp_domain.WebDeploymentHeader
	expected := r.Header.Get(pin)
	wake := r.Header.Get(subapp_domain.WakeDeploymentHeader)
	if p := g.probe.Load(); p != nil && r.Header.Get(appgateway.ProbeHeader) == p.token && r.Host == p.route.Host && r.URL.Path == "/" && r.Method == http.MethodGet {
		if p.route.Wake {
			pin, expected = subapp_domain.WakeDeploymentHeader, wake
		}
		if expected == strconv.FormatInt(p.route.DeploymentID, 10) {
			w.Header().Set(pin, expected)
			w.WriteHeader(http.StatusNoContent)
			return 0
		}
	}
	state, err := g.state(ctx, slug, expected != "" || wake != "")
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
		if state.app.Stopped || state.live == nil || expected != strconv.FormatInt(state.live.deploymentID, 10) {
			page(w, http.StatusServiceUnavailable, "应用路由已变化")
			return 0
		}
		w.Header().Set(pin, expected)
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
	if route == subapp_domain.RouteDenied || (route == subapp_domain.RoutePlatform && r.URL.Path != callbackPath && r.URL.Path != envPath) {
		page(w, http.StatusNotFound, "页面不存在")
		return 0
	}
	if route == subapp_domain.RoutePublic && ((expected == "" && wake == "") || (state.live != nil && state.live.manifest.Components.Route(r.URL.Path) == subapp_domain.RouteDenied)) {
		page(w, http.StatusNotFound, "页面不存在")
		return 0
	}
	if !g.allowedOrigin(r) {
		page(w, http.StatusForbidden, "请求来源无效")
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
		// Redirecting a frame to the workbench would nest the shell and loop if cookies are blocked.
		if framed {
			page(w, http.StatusUnauthorized, "应用会话不可用，请在工作台顶栏刷新应用")
			return 0
		}
		http.Redirect(w, r, g.loginURL(slug, state.app.ID, r), http.StatusFound)
		return 0
	}
	switch {
	case state.live == nil:
		page(w, http.StatusServiceUnavailable, "应用尚未部署")
	case state.app.Stopped:
		page(w, http.StatusServiceUnavailable, "应用已停用")
	case wake != "":
		g.wake(w, r, state, wake)
	case state.live.manifest.Components.Route(r.URL.Path) == subapp_domain.RouteAPI:
		g.proxy(w, r, state, viewer)
	case state.live.manifest.Components.Web == nil || (r.URL.Path != envPath && state.live.manifest.Components.Route(r.URL.Path) != subapp_domain.RouteWeb):
		page(w, http.StatusNotFound, "页面不存在")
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
func (g *Gateway) Authorize(ctx context.Context, userID int64, sessionDigest, slug, returnPath string, installation int64) (string, error) {
	if g.suffix == "" || g.opts.WorkbenchOrigin == "" {
		return "", subapp_domain.ErrGatewayDisabled
	}
	app, err := g.repo.SubApp.AppBySlug(ctx, slug)
	if err != nil {
		return "", err
	}
	if installation != app.ID || app.CurrentDeploymentID == nil || app.Stopped {
		return "", subapp_domain.ErrNotDeployed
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

// callback redeems a one-time code and scopes the browser session to this app host.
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
	cookie := &http.Cookie{
		Name: g.cookie, Value: token, Path: "/", MaxAge: int(sessionTTL.Seconds()),
		HttpOnly: true, Secure: g.opts.Secure, SameSite: http.SameSiteLaxMode,
	}
	// localhost and <slug>.apps.localhost are cross-site. Only cross-site frames
	// need a partitioned session scoped to the embedding site, including in development.
	if r.Header.Get("Sec-Fetch-Dest") == "iframe" && r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		cookie.Secure = true
		cookie.Partitioned = true
		cookie.SameSite = http.SameSiteNoneMode
	}
	http.SetCookie(w, cookie)
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, safeReturn(r.URL.Query().Get("return")), http.StatusSeeOther)
}

// loginURL preserves the original application path through the main-site handshake.
func (g *Gateway) loginURL(slug string, appID int64, r *http.Request) string {
	return strings.TrimSuffix(g.opts.WorkbenchOrigin, "/") + "/apps/open?" + url.Values{"app": {slug}, "installation": {strconv.FormatInt(appID, 10)}, "return": {r.URL.RequestURI()}}.Encode()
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

// state bypasses cached pointers for pinned Traefik requests. A concurrent change forces a fresh read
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
	if live.manifest, err = subapp_domain.ParseManifest(item.Release.Manifest); err != nil {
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

// randomToken generates independent login and app session secrets.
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
