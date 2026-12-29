package gateway

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

const identityLifetime = 60 * time.Second

type signingKey struct {
	private ed25519.PrivateKey
	id      string
	jwks    []byte
}

type identityClaims struct {
	Session   string `json:"sid,omitempty"`
	Workbench string `json:"workbench,omitempty"`
	jwt.RegisteredClaims
	Deployment string `json:"dep"`
	Via        string `json:"via"`
	Caller     string `json:"caller"`
	Mode       string `json:"mode,omitempty"`
}

// loadSigningKey shares one Ed25519 seed across restarts and API replicas, apart from login and app credentials.
func loadSigningKey(ctx context.Context, store *repository.SystemSettingRepository) (signingKey, error) {
	setting, err := store.Get(ctx, 0, subapp_domain.IdentitySetting)
	if err != nil {
		return signingKey{}, err
	}
	if setting.ID == 0 {
		seed := make([]byte, ed25519.SeedSize)
		if _, err := rand.Read(seed); err != nil {
			return signingKey{}, err
		}
		// Concurrent initializers must all use the winning value returned by the repository.
		setting, err = store.InitializeSystem(ctx, subapp_domain.IdentitySetting, seed)
		if err != nil {
			return signingKey{}, err
		}
	}
	if len(setting.Value) != ed25519.SeedSize {
		return signingKey{}, errors.New("子应用身份签名密钥损坏，请恢复原配置")
	}
	private := ed25519.NewKeyFromSeed(setting.Value)
	pub := private.Public().(ed25519.PublicKey)
	sum := sha256.Sum256(pub)
	id := base64.RawURLEncoding.EncodeToString(sum[:])
	raw, err := json.Marshal(map[string]any{"keys": []map[string]string{{
		"kty": "OKP", "crv": "Ed25519", "alg": jwt.SigningMethodEdDSA.Alg(), "use": "sig", "kid": id, "x": base64.RawURLEncoding.EncodeToString(pub),
	}}})
	return signingKey{private: private, id: id, jwks: raw}, err
}

// browserHeaders rechecks the live binding after any cold start, then signs exactly the identity sent upstream.
func (g *Gateway) browserHeaders(r *http.Request, appID, deploymentID int64, viewer repository.User) (http.Header, error) {
	slug, ok := g.slug(r.Host)
	if !ok {
		return nil, subapp_domain.ErrNotDeployed
	}
	manifest, err := g.repo.SubApp.ServingManifest(r.Context(), slug, appID, deploymentID)
	if err != nil {
		return nil, err
	}
	if manifest.Components.Route(r.URL.Path) != subapp_domain.RouteAPI {
		return nil, subapp_domain.ErrNotDeployed
	}
	now := time.Now()
	userID := strconv.FormatInt(viewer.ID, 10)
	// Bind app-local unlocks to this verified login without forwarding the session cookie.
	cookie, err := r.Cookie(g.cookie)
	if err != nil {
		return nil, subapp_domain.ErrNotDeployed
	}
	claims := identityClaims{Session: digest(cookie.Value), Workbench: strings.TrimSuffix(g.opts.WorkbenchOrigin, "/"), RegisteredClaims: jwt.RegisteredClaims{
		Issuer: subapp_domain.IdentityIssuer, Subject: userID, Audience: jwt.ClaimStrings{strconv.FormatInt(appID, 10)},
		IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(identityLifetime)),
	}, Deployment: strconv.FormatInt(deploymentID, 10), Via: subapp_domain.BrowserVia}
	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	token.Header["kid"] = g.key.id
	signed, err := token.SignedString(g.key.private)
	if err != nil {
		return nil, err
	}
	name := viewer.DisplayName
	if name == "" {
		name = viewer.Username
	}
	headers := http.Header{}
	headers.Set(subapp_domain.IdentityHeader, signed)
	headers.Set("X-Omw-User-Id", userID)
	headers.Set("X-Omw-User-Name", url.QueryEscape(name))
	// Rebuild cookies from parsed pairs so browser sessions cannot reach an application.
	var cookies []string
	for _, c := range r.Cookies() {
		if !sessionCookie(c.Name) {
			cookies = append(cookies, c.String())
		}
	}
	if len(cookies) > 0 {
		headers.Set("Cookie", strings.Join(cookies, "; "))
	}
	return headers, nil
}

// sessionCookie reserves both HTTP and HTTPS variants even when a proxy terminates TLS.
func sessionCookie(name string) bool {
	return name == auth_domain.SessionCookie || name == subapp_domain.AppCookie || name == subapp_domain.SecureAppCookie
}

// allowedOrigin enforces the same browser write policy for both proxy implementations.
func (g *Gateway) allowedOrigin(r *http.Request) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return true
	}
	origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
	return (origin == "" || strings.EqualFold(origin, g.apps.Scheme()+"://"+r.Host)) && site != "cross-site" && site != "same-site"
}

// VerificationTarget resolves the application from its server-side session. The caller cannot choose a return origin.
func (g *Gateway) VerificationTarget(ctx context.Context, user int64, parent, sid string) (repository.SubApp, string, error) {
	session, err := g.repo.SubApp.AppSession(ctx, sid)
	if err != nil {
		return repository.SubApp{}, "", err
	}
	if session.UserID != user || session.SessionDigest != parent {
		return repository.SubApp{}, "", auth_domain.ErrUnauthorized
	}
	app, err := g.repo.SubApp.App(ctx, session.AppID)
	if err != nil {
		return repository.SubApp{}, "", err
	}
	if app.Stopped || app.CurrentDeploymentID == nil {
		return repository.SubApp{}, "", subapp_domain.ErrNotDeployed
	}
	return app, g.apps.Scheme() + "://" + app.Slug + g.suffix, nil
}

// VerificationProof signs a one-use challenge with a purpose that cannot authenticate ordinary requests.
func (g *Gateway) VerificationProof(app repository.SubApp, user int64, sid, challenge string) (string, error) {
	now := time.Now()
	claims := identityClaims{RegisteredClaims: jwt.RegisteredClaims{
		Issuer: subapp_domain.IdentityIssuer, Subject: strconv.FormatInt(user, 10), Audience: jwt.ClaimStrings{strconv.FormatInt(app.ID, 10)},
		ID: challenge, IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(30 * time.Second)),
	}, Session: sid, Deployment: strconv.FormatInt(*app.CurrentDeploymentID, 10), Via: subapp_domain.VerificationVia}
	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	token.Header["kid"] = g.key.id
	return token.SignedString(g.key.private)
}
