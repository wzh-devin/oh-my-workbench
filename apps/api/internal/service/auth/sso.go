package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/oauth2"

	"github.com/devin/oh-my-workbench/api/internal/config"
	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
)

type provider struct {
	oauth2.Config
	userinfo   string
	configured bool
}

// providers fixes the endpoints and callback origin on the server for both login and binding.
func providers(cfg config.Config) map[string]provider {
	out := map[string]provider{}
	clients := map[string]config.OAuthClient{
		auth_domain.ProviderGoogle: cfg.Google,
		auth_domain.ProviderGitHub: cfg.GitHub,
	}
	for name, client := range clients {
		p := provider{
			configured: client.ClientID != "" && client.ClientSecret != "",
			Config: oauth2.Config{
				ClientID:     client.ClientID,
				ClientSecret: client.ClientSecret,
				RedirectURL:  cfg.WorkbenchOrigin + "/api/auth/sso/" + name + "/callback",
			},
		}
		p.Endpoint.AuthStyle = oauth2.AuthStyleInParams
		switch name {
		case auth_domain.ProviderGoogle:
			p.Endpoint.AuthURL = "https://accounts.google.com/o/oauth2/v2/auth"
			p.Endpoint.TokenURL = "https://oauth2.googleapis.com/token"
			p.Scopes = []string{"openid", "profile", "email"}
			p.userinfo = "https://openidconnect.googleapis.com/v1/userinfo"
		case auth_domain.ProviderGitHub:
			p.Endpoint.AuthURL = "https://github.com/login/oauth/authorize"
			p.Endpoint.TokenURL = "https://github.com/login/oauth/access_token"
			p.userinfo = "https://api.github.com/user"
		}
		out[name] = p
	}
	return out
}

// EnabledProviders exposes availability without revealing bindings or client credentials.
func (s Service) EnabledProviders() []string {
	names := []string{}
	for name, p := range s.providers {
		if p.configured {
			names = append(names, name)
		}
	}
	return names
}

type Authorization struct {
	Session string
	From    string
}

// authorizationKey requires the same browser cookie, provider, and random state on return.
func authorizationKey(name, state, verifier string) string {
	digest := sha256.Sum256([]byte(name + ":" + state + ":" + verifier))
	return hex.EncodeToString(digest[:])
}

// StartSSO keeps the PKCE verifier in an HttpOnly cookie and the intended operation on the server.
func (s Service) StartSSO(ctx context.Context, name, origin, ip string, flow Authorization) (string, string, error) {
	p := s.providers[name]
	if !p.configured {
		return "", "", auth_domain.ErrSSOUnavailable
	}
	if origin != s.origin {
		return "", "", auth_domain.ErrInput
	}
	state, verifier := rand.Text(), oauth2.GenerateVerifier()
	data, err := json.Marshal(flow)
	if err != nil {
		return "", "", err
	}
	if err = s.repo.AuthSession.SaveAuthorization(ctx, ip, authorizationKey(name, state, verifier), data); err != nil {
		return "", "", err
	}
	return p.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier), oauth2.SetAuthURLParam("prompt", "select_account")), verifier, nil
}

// TakeSSO consumes the original operation before attempting to exchange the authorization code.
func (s Service) TakeSSO(ctx context.Context, name, state, verifier string) (Authorization, error) {
	var flow Authorization
	data, err := s.repo.AuthSession.TakeAuthorization(ctx, authorizationKey(name, state, verifier))
	if err != nil {
		return flow, err
	}
	err = json.Unmarshal(data, &flow)
	return flow, err
}

// identity retrieves the stable provider ID. Provider error bodies and tokens never enter logs or storage.
func (p provider) identity(ctx context.Context, name, code, verifier string) (string, string, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	ctx = context.WithValue(ctx, oauth2.HTTPClient, client)
	token, err := p.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		return "", "", auth_domain.ErrSSOProvider
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.userinfo, nil)
	if err != nil {
		return "", "", err
	}
	token.SetAuthHeader(req)
	res, err := client.Do(req)
	if err != nil {
		return "", "", auth_domain.ErrSSOProvider
	}
	defer res.Body.Close()
	var info struct {
		Sub   string
		Email string
		ID    int64
		Login string
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if err != nil || res.StatusCode != http.StatusOK || json.Unmarshal(data, &info) != nil {
		return "", "", auth_domain.ErrSSOProvider
	}
	switch name {
	case auth_domain.ProviderGoogle:
		if info.Sub != "" && len(info.Sub) <= 255 {
			label := strings.TrimSpace(info.Email)
			if label == "" {
				label = info.Sub
			}
			return info.Sub, label, nil
		}
	case auth_domain.ProviderGitHub:
		if info.ID > 0 && info.Login != "" {
			return strconv.FormatInt(info.ID, 10), info.Login, nil
		}
	}
	return "", "", auth_domain.ErrSSOProvider
}

// FinishSSO links only to a reauthenticated session or signs in an existing active account.
func (s Service) FinishSSO(ctx context.Context, name, code, verifier, bindingToken string) (string, error) {
	p := s.providers[name]
	if !p.configured {
		return "", auth_domain.ErrSSOUnavailable
	}
	subject, label, err := p.identity(ctx, name, code, verifier)
	if err != nil {
		return "", err
	}
	if bindingToken != "" {
		// Recheck revocation after the external round trip before persisting an additional login.
		current, err := s.Authenticate(ctx, bindingToken)
		if err != nil {
			return "", err
		}
		return "", s.repo.User.BindIdentity(ctx, current.User.ID, name, subject, label)
	}
	user, err := s.repo.User.ByIdentity(ctx, name, subject)
	if err != nil {
		return "", err
	}
	if err = s.repo.User.RecordLogin(ctx, user.ID); err != nil {
		return "", err
	}
	return s.issueSession(ctx, user)
}

// UnbindSSO also permits removal after an administrator disables the OAuth client.
func (s Service) UnbindSSO(ctx context.Context, id int64, name, password string) error {
	if _, ok := s.providers[name]; !ok {
		return auth_domain.ErrInput
	}
	if err := s.VerifyPassword(ctx, id, password); err != nil {
		return err
	}
	return s.repo.User.UnbindIdentity(ctx, id, name)
}
