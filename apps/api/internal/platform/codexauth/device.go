// Package codexauth implements the OAuth device flow used by the Codex CLI.
package codexauth

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
)

const (
	issuer          = "https://auth.openai.com"
	clientID        = "app_EMoamEEZ73f0CkXaXp7hrann"
	VerificationURL = issuer + "/codex/device"
	DeviceLifetime  = 15 * time.Minute
)

// OAuth requests must stay on the issuer and only expose locally defined errors.
var client = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type Device struct {
	ID       string
	UserCode string
	Interval time.Duration
}

// Credentials is encrypted as a unit so a rotated token pair is persisted together.
type Credentials struct {
	AccessToken  string    `json:"accessToken"`
	RefreshToken string    `json:"refreshToken"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

// Start requests the one-time code and the upstream polling interval.
func Start(ctx context.Context) (Device, error) {
	var result struct {
		ID       string      `json:"device_auth_id"`
		UserCode string      `json:"user_code"`
		Usercode string      `json:"usercode"`
		Interval json.Number `json:"interval"`
	}
	status, err := postJSON(ctx, "/api/accounts/deviceauth/usercode", map[string]string{"client_id": clientID}, &result)
	if err != nil {
		return Device{}, err
	}
	if status == http.StatusNotFound {
		return Device{}, agent_domain.ErrCodexDeviceDisabled
	}
	code := result.UserCode
	if code == "" {
		code = result.Usercode
	}
	seconds, _ := result.Interval.Int64()
	if !success(status) || result.ID == "" || code == "" || len(code) > 64 || seconds > 60 {
		return Device{}, agent_domain.ErrCodexUnavailable
	}
	return Device{ID: result.ID, UserCode: code, Interval: time.Duration(max(5, seconds)) * time.Second}, nil
}

// Poll exchanges the device authorization for tokens once the browser step is complete.
func Poll(ctx context.Context, device Device) (*Credentials, error) {
	var result struct {
		Code     string `json:"authorization_code"`
		Verifier string `json:"code_verifier"`
	}
	status, err := postJSON(ctx, "/api/accounts/deviceauth/token", map[string]string{
		"device_auth_id": device.ID,
		"user_code":      device.UserCode,
	}, &result)
	if err != nil {
		return nil, err
	}
	if status == http.StatusForbidden || status == http.StatusNotFound {
		return nil, nil
	}
	if !success(status) || result.Code == "" || result.Verifier == "" {
		return nil, agent_domain.ErrCodexUnavailable
	}
	return exchange(ctx, url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {result.Code},
		"code_verifier": {result.Verifier},
		"redirect_uri":  {issuer + "/deviceauth/callback"},
	})
}

// Refresh obtains a replacement token pair before the access token expires.
func Refresh(ctx context.Context, refreshToken string) (*Credentials, error) {
	return exchange(ctx, url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {refreshToken},
	})
}

func exchange(ctx context.Context, form url.Values) (*Credentials, error) {
	form.Set("client_id", clientID)
	var result struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int64  `json:"expires_in"`
	}
	status, err := post(ctx, "/oauth/token", "application/x-www-form-urlencoded", strings.NewReader(form.Encode()), &result)
	if err != nil {
		return nil, err
	}
	if form.Get("grant_type") == "refresh_token" && (status == http.StatusBadRequest || status == http.StatusUnauthorized || status == http.StatusForbidden) {
		return nil, agent_domain.ErrCodexReauth
	}
	if !success(status) || result.AccessToken == "" {
		return nil, agent_domain.ErrCodexUnavailable
	}
	refreshToken := result.RefreshToken
	if refreshToken == "" {
		refreshToken = form.Get("refresh_token")
	}
	expiresAt := accessExpiry(result.AccessToken, result.ExpiresIn)
	if refreshToken == "" || !expiresAt.After(time.Now()) {
		return nil, agent_domain.ErrCodexUnavailable
	}
	return &Credentials{AccessToken: result.AccessToken, RefreshToken: refreshToken, ExpiresAt: expiresAt}, nil
}

// An issuer may omit expires_in. Use the access token's expiry only for refresh scheduling.
func accessExpiry(accessToken string, expiresIn int64) time.Time {
	if expiresIn > 0 && expiresIn <= int64(365*24*time.Hour/time.Second) {
		return time.Now().Add(time.Duration(expiresIn) * time.Second)
	}
	parts := strings.Split(accessToken, ".")
	if len(parts) != 3 {
		return time.Time{}
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	var claims struct {
		Exp int64 `json:"exp"`
	}
	if err != nil || json.Unmarshal(payload, &claims) != nil || claims.Exp <= 0 {
		return time.Time{}
	}
	return time.Unix(claims.Exp, 0)
}

func success(status int) bool { return status >= 200 && status < 300 }

func postJSON(ctx context.Context, path string, fields map[string]string, result any) (int, error) {
	body, err := json.Marshal(fields)
	if err != nil {
		return 0, agent_domain.ErrCodexUnavailable
	}
	return post(ctx, path, "application/json", bytes.NewReader(body), result)
}

func post(ctx context.Context, path, contentType string, body io.Reader, result any) (int, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, issuer+path, body)
	if err != nil {
		return 0, agent_domain.ErrCodexUnavailable
	}
	request.Header.Set("Content-Type", contentType)
	request.Header.Set("Accept", "application/json")
	response, err := client.Do(request)
	if err != nil {
		return 0, agent_domain.ErrCodexUnavailable
	}
	defer response.Body.Close()
	if !success(response.StatusCode) {
		return response.StatusCode, nil
	}
	const maxSize = 64 << 10
	raw, err := io.ReadAll(io.LimitReader(response.Body, maxSize+1))
	if err != nil || len(raw) > maxSize || json.Unmarshal(raw, result) != nil {
		return 0, agent_domain.ErrCodexUnavailable
	}
	return response.StatusCode, nil
}
