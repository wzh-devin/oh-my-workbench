package gateway

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/golang-jwt/jwt/v5"
	strict_json "sigs.k8s.io/json"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
)

// actionTicket is local to the controller. It never contains session cookies or application data.
type actionTicket struct {
	workbench        bool
	route            appgateway.Deployment
	mode, requestID  string
	userID, callerID int64
	admitted         atomic.Bool
}

// authorizeAction consumes the ticket once and signs only after Traefik selected the pinned upstream.
func (g *Gateway) authorizeAction(r *http.Request, appID, depID int64, instance, endpoint string) (http.Header, int, error) {
	value, ok := g.tickets.LoadAndDelete(r.Header.Get(domain.ActionTicketHeader))
	if !ok {
		return nil, http.StatusNotFound, nil
	}
	t := value.(*actionTicket)
	d := t.route
	if r.Method != http.MethodPost || r.Host != d.Host || r.URL.RequestURI() != domain.ActionPrefix+"/"+t.mode ||
		d.AppID != appID || d.DeploymentID != depID || d.InstanceID != instance || d.Endpoint.String() != endpoint {
		return nil, http.StatusForbidden, nil
	}
	if _, err := g.apps.VerifyInstance(r.Context(), appID, depID, instance, endpoint); err != nil {
		return nil, http.StatusServiceUnavailable, err
	}
	now := time.Now()
	claims := identityClaims{RegisteredClaims: jwt.RegisteredClaims{
		Issuer: domain.IdentityIssuer, Subject: strconv.FormatInt(t.userID, 10), Audience: jwt.ClaimStrings{strconv.FormatInt(appID, 10)},
		ID: t.requestID, IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(identityLifetime)),
	}, Via: domain.AgentVia, Deployment: strconv.FormatInt(depID, 10), Mode: t.mode}
	if t.workbench {
		claims.Via = domain.WorkbenchVia
	}
	if t.callerID != 0 {
		claims.Via = domain.ApplicationVia
		claims.Caller = strconv.FormatInt(t.callerID, 10)
		claims.Subject = "app:" + claims.Caller
	}
	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	token.Header["kid"] = g.key.id
	signed, err := token.SignedString(g.key.private)
	if err != nil {
		return nil, http.StatusServiceUnavailable, err
	}
	t.admitted.Store(true)
	return http.Header{domain.IdentityHeader: {signed}}, http.StatusOK, nil
}

// InvokeAction performs one POST through the existing listener. A redirect, disconnect or unusable
// receipt after admission cannot establish whether a mutation happened and must never trigger a retry.
func (g *Gateway) InvokeAction(ctx context.Context, route appgateway.Deployment, decl domain.ActionDecl, actor appaction.Actor, input json.RawMessage) (appaction.Result, error) {
	var zero appaction.Result
	_, done := g.control.Begin(route.Host, route.DeploymentID, route.InstanceID)
	if done == nil {
		return zero, appaction.ErrConflict
	}
	defer done()
	payload, err := json.Marshal(struct {
		RequestID string          `json:"requestId"`
		Input     json.RawMessage `json:"input"`
	}{actor.RequestID, input})
	if err != nil {
		return zero, appaction.ErrArguments
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://"+g.internal+domain.ActionPrefix+"/"+decl.Mode, bytes.NewReader(payload))
	if err != nil {
		return zero, err
	}
	ticket := &actionTicket{workbench: actor.Workbench, route: route, mode: decl.Mode, requestID: actor.RequestID, userID: actor.UserID, callerID: actor.CallerID}
	nonce := rand.Text()
	g.tickets.Store(nonce, ticket)
	defer g.tickets.Delete(nonce)
	req.Host = route.Host
	req.Header.Set(domain.ActionTicketHeader, nonce)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(req)
	if err != nil {
		return zero, appaction.ErrUnknown
	}
	defer response.Body.Close()
	if !ticket.admitted.Load() {
		return zero, appaction.ErrConflict
	}
	switch response.StatusCode {
	case http.StatusOK:
	case http.StatusBadRequest:
		return zero, appaction.ErrArguments
	case http.StatusNotFound:
		return zero, appaction.ErrNotFound
	case http.StatusForbidden, http.StatusConflict:
		return zero, appaction.ErrConflict
	default:
		return zero, appaction.ErrUnknown
	}
	// Allow bounded envelope overhead, then enforce the application's limit on the result alone.
	maxBody := int64(decl.MaxResultBytes) + 1024
	body, err := io.ReadAll(io.LimitReader(response.Body, maxBody+1))
	if err != nil || int64(len(body)) > maxBody || !utf8.Valid(body) {
		return zero, appaction.ErrUnknown
	}
	var reply struct {
		RequestID string          `json:"requestId"`
		Result    json.RawMessage `json:"result"`
	}
	issues, err := strict_json.UnmarshalStrict(body, &reply)
	if err != nil || len(issues) != 0 || reply.RequestID != actor.RequestID || len(reply.Result) == 0 || len(reply.Result) > decl.MaxResultBytes {
		return zero, appaction.ErrUnknown
	}
	return appaction.Result{Data: reply.Result, Receipt: map[string]string{"requestId": reply.RequestID, "deployment": fmt.Sprint(route.DeploymentID)}}, nil
}

// RunActions serves only the private application ingress address, independently of the public HTTP router.
func (g *Gateway) RunActions(ctx context.Context, host string) error {
	addr, err := net.ResolveTCPAddr("tcp4", net.JoinHostPort(host, strconv.Itoa(domain.ActionPort)))
	if err != nil {
		return err
	}
	if !addr.IP.IsPrivate() && !addr.IP.IsLoopback() {
		return errors.New("application listener requires a private network address")
	}
	ln, err := net.ListenTCP("tcp4", addr)
	if err != nil {
		return err
	}
	// Only the private Traefik listener may attest the application IP. It overwrites the client header.
	srv := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		peer, err := netip.ParseAddrPort(r.RemoteAddr)
		source, parseErr := netip.ParseAddr(r.Header.Get(appgateway.SourceHeader))
		gateway, resolveErr := net.ResolveTCPAddr("tcp4", g.listener)
		if err != nil || parseErr != nil || resolveErr != nil || !source.IsPrivate() || peer.Addr().Unmap() != gateway.AddrPort().Addr().Unmap() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		r.RemoteAddr = netip.AddrPortFrom(source, peer.Port()).String()
		g.ServeAction(w, r)
	}), ReadTimeout: 5 * time.Second, WriteTimeout: 2 * time.Minute, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 8 << 10}
	stop := context.AfterFunc(ctx, func() { srv.Close() })
	defer stop()
	if err := srv.Serve(ln); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// ServeAction checks the gateway-attested private caller and the launch token.
func (g *Gateway) ServeAction(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.URL.RequestURI() != domain.ActionPath {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if err != nil || !ok || token == "" {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 68<<10))
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	var in struct {
		RequestID string          `json:"requestId"`
		AppID     string          `json:"appId"`
		Mode      string          `json:"mode"`
		Input     json.RawMessage `json:"input"`
	}
	issues, err := strict_json.UnmarshalStrict(body, &in)
	if err != nil || len(issues) > 0 || !utf8.Valid(body) || strings.TrimSpace(in.RequestID) == "" || len(in.RequestID) > 128 || !domain.SlugPattern.MatchString(in.AppID) || in.Mode == "" || len(in.Mode) > 128 || len(in.Input) == 0 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	result, err := g.apps.InvokeFromApp(r.Context(), peer.Addr().Unmap(), token, in.RequestID, in.AppID, in.Mode, in.Input)
	switch {
	case errors.Is(err, domain.ErrDeploymentCredential):
		w.WriteHeader(http.StatusForbidden)
	case errors.Is(err, appaction.ErrArguments):
		w.WriteHeader(http.StatusBadRequest)
	case errors.Is(err, appaction.ErrNotFound):
		w.WriteHeader(http.StatusNotFound)
	case errors.Is(err, appaction.ErrReplay), errors.Is(err, appaction.ErrConflict), errors.Is(err, domain.ErrDraining):
		w.WriteHeader(http.StatusConflict)
	case err != nil:
		w.WriteHeader(http.StatusBadGateway)
	default:
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if err := json.NewEncoder(w).Encode(map[string]any{"requestId": in.RequestID, "result": result.Data}); err != nil {
			slog.Warn("application caller disconnected", "error", err)
		}
	}
}
