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

type browserClaims struct {
	jwt.RegisteredClaims
	Deployment string `json:"dep"`
	Via        string `json:"via"`
	Caller     string `json:"caller"`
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
	if manifest.Components != nil {
		if manifest.Components.Route(r.URL.Path) != subapp_domain.RouteAPI {
			return nil, subapp_domain.ErrNotDeployed
		}
	} else if manifest.Runtime != subapp_domain.RuntimeDeno || (manifest.HealthCheckPath != "/" && r.URL.Path == manifest.HealthCheckPath) {
		return nil, subapp_domain.ErrNotDeployed
	}
	now := time.Now()
	userID := strconv.FormatInt(viewer.ID, 10)
	claims := browserClaims{RegisteredClaims: jwt.RegisteredClaims{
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

// CheckUpstream authorizes a trusted route binding. Public headers never supply the app or deployment IDs.
func (g *Gateway) CheckUpstream(r *http.Request, appID, deploymentID int64) (http.Header, int, error) {
	if !g.allowedOrigin(r) {
		return nil, http.StatusForbidden, nil
	}
	if subapp_domain.PublicPath(r.URL.Path) != subapp_domain.RoutePublic {
		return nil, http.StatusNotFound, nil
	}
	viewer, err := g.authorized(r.Context(), r, appID)
	if errors.Is(err, auth_domain.ErrUnauthorized) {
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			slug, ok := g.slug(r.Host)
			if !ok {
				return nil, http.StatusNotFound, nil
			}
			return http.Header{"Location": {g.loginURL(slug, r)}}, http.StatusFound, nil
		}
		return nil, http.StatusUnauthorized, nil
	}
	if err != nil {
		return nil, http.StatusServiceUnavailable, err
	}
	headers, err := g.browserHeaders(r, appID, deploymentID, viewer)
	if errors.Is(err, subapp_domain.ErrNotDeployed) {
		return nil, http.StatusServiceUnavailable, nil
	}
	if err != nil {
		return nil, http.StatusServiceUnavailable, err
	}
	return headers, http.StatusOK, nil
}
