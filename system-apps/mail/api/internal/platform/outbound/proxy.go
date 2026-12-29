// Package outbound owns the configured proxy; services retain destination validation.
package outbound

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/proxy"
)

// gatewayDialer keeps fixed service routes ahead of the authenticated deployment proxy.
type gatewayDialer struct {
	net.Dialer
	gateway  string
	ports    map[string]uint16
	outbound proxy.ContextDialer
}

// Routed preserves approved hostnames for remote DNS at the gateway or SOCKS proxy.
func Routed(dialer proxy.ContextDialer, address string) bool {
	if _, ok := dialer.(*proxy.PerHost); ok {
		return true
	}
	d, ok := dialer.(*gatewayDialer)
	return ok && (d.outbound != nil || d.ports[strings.ToLower(address)] != 0)
}

// DialContext resolves the deployment's private listener before dialing a service or SOCKS proxy.
func (d *gatewayDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	if port := d.ports[strings.ToLower(address)]; port != 0 {
		address = net.JoinHostPort(d.gateway, strconv.Itoa(int(port)))
	} else if d.outbound != nil {
		return d.outbound.DialContext(ctx, network, address)
	} else if d.ports != nil {
		return nil, errors.New("目标未在部署配置中授权")
	}
	return d.Dialer.DialContext(ctx, network, address)
}

// NewDialer routes service traffic and any configured upstream proxy through the private gateway.
func NewDialer(rawURL string) (proxy.ContextDialer, error) {
	direct := &gatewayDialer{Dialer: net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}, gateway: os.Getenv("OMW_EGRESS_GATEWAY")}
	if raw := os.Getenv("OMW_EGRESS_ROUTES"); raw != "" {
		if net.ParseIP(direct.gateway) == nil || json.Unmarshal([]byte(raw), &direct.ports) != nil {
			return nil, errors.New("invalid deployment network routes")
		}
	}
	if raw := os.Getenv("OMW_EGRESS_PROXY"); raw != "" {
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "socks5h" || u.Hostname() != direct.gateway || u.Port() == "" || u.User == nil {
			return nil, errors.New("invalid deployment proxy")
		}
		// The first hop must use the underlying TCP dialer to avoid proxy recursion.
		dial, err := proxy.FromURL(u, &direct.Dialer)
		if err != nil {
			return nil, errors.New("invalid deployment proxy")
		}
		direct.outbound = dial.(proxy.ContextDialer)
	}
	if rawURL == "" {
		return direct, nil
	}
	u, err := url.Parse(rawURL)
	if err != nil || (u.Scheme != "socks5" && u.Scheme != "socks5h") || u.Hostname() == "" || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("代理地址必须为 socks5:// 或 socks5h:// 代理地址")
	}
	if port := u.Port(); port != "" {
		number, err := strconv.Atoi(port)
		if err != nil || number < 1 || number > 65535 {
			return nil, errors.New("代理端口无效")
		}
	}
	dialer, err := proxy.FromURL(u, direct)
	if err != nil {
		return nil, errors.New("代理配置无效")
	}
	if _, ok := dialer.(proxy.ContextDialer); !ok {
		return nil, errors.New("代理不支持取消连接")
	}
	// Local infrastructure must remain reachable even when the outbound proxy is down.
	routes := proxy.NewPerHost(dialer, direct)
	routes.AddFromString("localhost,*.localhost,*.local,*.internal,*.lan,127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,169.254.0.0/16,::1/128,fc00::/7,fe80::/10")
	return routes, nil
}
