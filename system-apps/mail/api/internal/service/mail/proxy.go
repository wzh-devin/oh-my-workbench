package mail

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/idna"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/platform/outbound"
)

// Only these fixed TLS targets may be used to test a draft, without login or delivery.
var proxyTargets = map[string]string{
	outbound.QQ:    net.JoinHostPort(providerHosts["QQ"], "993"),
	outbound.Gmail: net.JoinHostPort(providerHosts["Gmail"], "993"),
	outbound.Push:  "fcm.googleapis.com:443",
}

// readProxy decrypts the singleton configuration. Only a never-configured owner defaults to direct.
func (s *Service) readProxy(ctx context.Context) (mail_domain.ProxySettings, int64, error) {
	row, err := s.repository.User.MailProxy(ctx)
	var settings mail_domain.ProxySettings
	if err != nil {
		return settings, 0, err
	}
	if row.ProxyCiphertext == nil {
		settings.Version = row.ProxyVersion
		settings.Routes = make(map[string]mail_domain.ProxyRoute, len(proxyTargets))
		for name := range proxyTargets {
			settings.Routes[name] = mail_domain.ProxyRoute{Mode: mail_domain.ProxyDirect}
		}
	} else {
		data, err := s.cipher.open(fmt.Sprintf("mail-proxy:%d", row.ID), row.ProxyCiphertext)
		if err != nil {
			return settings, 0, err
		}
		if json.Unmarshal(data, &settings) != nil || settings.Version != row.ProxyVersion {
			return settings, 0, mail_domain.ErrUnavailable
		}
	}
	return settings, row.ID, nil
}

// loadProxy checks that the caller owns this installation's network preferences.
func (s *Service) loadProxy(ctx context.Context, userID int64) (mail_domain.ProxySettings, error) {
	settings, owner, err := s.readProxy(ctx)
	if err != nil {
		return mail_domain.ProxySettings{}, err
	}
	if owner != userID {
		return mail_domain.ProxySettings{}, mail_domain.ErrNotFound
	}
	return settings, nil
}

// publicProxy removes all passwords before a settings object leaves the service.
func publicProxy(settings mail_domain.ProxySettings) mail_domain.ProxySettings {
	settings.Shared.Password = ""
	for name, route := range settings.Routes {
		route.Password = ""
		settings.Routes[name] = route
	}
	return settings
}

// ProxySettings returns editable endpoints without returning reusable secrets.
func (s *Service) ProxySettings(ctx context.Context, userID int64) (mail_domain.ProxySettings, error) {
	settings, err := s.loadProxy(ctx, userID)
	if err != nil {
		return mail_domain.ProxySettings{}, err
	}
	return publicProxy(settings), nil
}

// normalizeEndpoint accepts a bare host:port or a SOCKS URL with separate optional credentials.
func normalizeEndpoint(input, saved mail_domain.ProxyEndpoint) (mail_domain.ProxyEndpoint, error) {
	raw := strings.TrimSpace(input.Address)
	if !strings.Contains(raw, "://") {
		raw = "socks5://" + raw
	}
	u, err := url.Parse(raw)
	invalid := fmt.Errorf("%w，请填写 SOCKS5 主机和端口，认证信息请单独填写", mail_domain.ErrInvalid)
	if err != nil || (u.Scheme != "socks5" && u.Scheme != "socks5h") || u.User != nil || u.Path != "" || strings.ContainsAny(raw, "?#%") {
		return input, invalid
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if ip := net.ParseIP(host); ip != nil {
		host = ip.String()
	} else {
		host, err = idna.Lookup.ToASCII(host)
		if err != nil || len(host) == 0 || len(host) > 253 || strings.Contains(host, "..") || strings.HasPrefix(host, ".") {
			return input, invalid
		}
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 {
		return input, invalid
	}
	input.Address = u.Scheme + "://" + net.JoinHostPort(host, strconv.Itoa(int(port)))
	input.Username = strings.TrimSpace(input.Username)
	// Never forward a retained secret to a newly entered proxy or identity.
	if input.Username != "" && input.Password == "" && input.Username == saved.Username && input.Address == saved.Address {
		input.Password = saved.Password
	}
	if (input.Username == "") != (input.Password == "") || len(input.Username) > 255 || len(input.Password) > 255 {
		return input, fmt.Errorf("%w，请同时填写代理用户名和密码，每项最多 255 字节", mail_domain.ErrInvalid)
	}
	return input, nil
}

// SaveProxySettings applies all routes atomically and retires only changed connections.
func (s *Service) SaveProxySettings(ctx context.Context, userID int64, input mail_domain.ProxySettings) (mail_domain.ProxySettings, error) {
	var empty mail_domain.ProxySettings
	if s.cipher == nil {
		return empty, mail_domain.ErrDisabled
	}
	saved, err := s.loadProxy(ctx, userID)
	if err != nil {
		return empty, err
	}
	if input.Version != saved.Version {
		return empty, mail_domain.ErrConflict
	}
	if len(input.Routes) != len(proxyTargets) {
		return empty, mail_domain.ErrInvalid
	}
	if input.Shared != (mail_domain.ProxyEndpoint{}) {
		input.Shared, err = normalizeEndpoint(input.Shared, saved.Shared)
		if err != nil {
			return empty, err
		}
	}
	var changed []string
	for name := range proxyTargets {
		route := input.Routes[name]
		if route.Mode == mail_domain.ProxyCustom {
			route.ProxyEndpoint, err = normalizeEndpoint(route.ProxyEndpoint, saved.Routes[name].ProxyEndpoint)
			if err != nil {
				return empty, err
			}
		} else {
			route.ProxyEndpoint = mail_domain.ProxyEndpoint{}
			if route.Mode == mail_domain.ProxyShared && input.Shared.Address == "" {
				return empty, fmt.Errorf("%w，请先填写统一代理地址", mail_domain.ErrInvalid)
			}
		}
		input.Routes[name] = route
		next, err := input.Endpoint(name)
		if err != nil {
			return empty, err
		}
		previous, err := saved.Endpoint(name)
		if err != nil {
			return empty, err
		}
		if previous != next {
			changed = append(changed, name)
		}
	}
	input.Version++
	data, err := json.Marshal(input)
	if err != nil {
		return empty, err
	}
	ciphertext := s.cipher.seal(fmt.Sprintf("mail-proxy:%d", userID), data)
	if err = s.repository.User.SaveMailProxy(ctx, userID, saved.Version, ciphertext, changed); err != nil {
		return empty, err
	}
	if len(changed) > 0 {
		select {
		case s.routesChanged <- struct{}{}:
		default:
		}
	}
	return publicProxy(input), nil
}

// dialURL includes credentials only for the outbound dialer, never for API responses or logs.
func dialURL(endpoint mail_domain.ProxyEndpoint) string {
	if endpoint.Username == "" {
		return endpoint.Address
	}
	return strings.Replace(endpoint.Address, "://", "://"+url.UserPassword(endpoint.Username, endpoint.Password).String()+"@", 1)
}

// proxyAddress resolves each new connection using the latest committed settings.
func (s *Service) proxyAddress(ctx context.Context, userID int64, name string) (string, error) {
	settings, err := s.loadProxy(ctx, userID)
	if err != nil {
		return "", err
	}
	endpoint, err := settings.Endpoint(name)
	if err != nil {
		return "", err
	}
	return dialURL(endpoint), nil
}

// AllowsProxyTarget confirms only active, saved proxy hosts for the private gateway.
func (s *Service) AllowsProxyTarget(ctx context.Context, target string) bool {
	settings, _, err := s.readProxy(ctx)
	if err != nil || target == "" {
		return false
	}
	for name := range proxyTargets {
		endpoint, err := settings.Endpoint(name)
		if err != nil {
			return false
		}
		_, host, ok := strings.Cut(endpoint.Address, "://")
		if ok && host == target {
			return true
		}
	}
	return false
}

// TestProxy verifies TLS to a fixed service through a draft route without changing live settings.
func (s *Service) TestProxy(ctx context.Context, userID int64, version int, name string, route mail_domain.ProxyRoute) (int64, error) {
	target, ok := proxyTargets[name]
	if !ok {
		return 0, mail_domain.ErrInvalid
	}
	settings, err := s.loadProxy(ctx, userID)
	if err != nil {
		return 0, err
	}
	if version != settings.Version {
		return 0, mail_domain.ErrConflict
	}
	var address string
	if route.Mode != mail_domain.ProxyDirect {
		var saved mail_domain.ProxyEndpoint
		switch route.Mode {
		case mail_domain.ProxyShared:
			saved = settings.Shared
		case mail_domain.ProxyCustom:
			saved = settings.Routes[name].ProxyEndpoint
		default:
			return 0, mail_domain.ErrInvalid
		}
		endpoint, err := normalizeEndpoint(route.ProxyEndpoint, saved)
		if err != nil {
			return 0, err
		}
		address = dialURL(endpoint)
	}
	dialer, err := outbound.NewDialer(address)
	if err != nil {
		return 0, mail_domain.ErrInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	host, _, _ := net.SplitHostPort(target)
	start := time.Now()
	config := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	var conn net.Conn
	if name == outbound.Push {
		// The push transport validates DNS itself, so do not race it with resolved IPs.
		conn, err = dialMailboxAddresses(ctx, pushDialer{dialer}, []string{target}, config)
	} else {
		conn, err = dialMailboxTLS(ctx, dialer, target, config)
	}
	if err != nil {
		return 0, mail_domain.ErrProxyTest
	}
	elapsed := time.Since(start).Milliseconds()
	_ = conn.Close()
	return elapsed, nil
}
