package appgateway

import (
	"context"
	"net"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/outbound"
	"github.com/things-go/go-socks5"
)

// PrivateTarget checks a saved destination in the application which owns its settings.
type PrivateTarget func(context.Context, Deployment, string) bool

// outboundSession belongs to a single TCP handshake. It never carries a workbench login.
type outboundSession struct {
	control *Control
	suffix  string
	check   PrivateTarget
	ctx     context.Context
	client  net.Conn
	route   Deployment
	origin  *url.URL
}

// ServeOutbound runs a single authenticated SOCKS5 CONNECT session and owns both TCP streams.
func (c *Control) ServeOutbound(ctx context.Context, conn net.Conn, origin *url.URL, suffix string, check PrivateTarget) error {
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if err := conn.SetDeadline(time.Now().Add(15 * time.Second)); err != nil {
		conn.Close()
		return err
	}
	s := &outboundSession{control: c, client: conn, ctx: ctx, origin: origin, suffix: suffix, check: check}
	server := socks5.NewServer(socks5.WithCredential(s), socks5.WithRule(&socks5.PermitCommand{EnableConnect: true}),
		socks5.WithResolver(s), socks5.WithDialAndRequest(s.dial))
	return server.ServeConn(conn)
}

// Valid verifies the per-launch proxy secret before any DNS request.
func (s *outboundSession) Valid(user, password, _ string) bool {
	d, ok := s.control.outboundRoute(user, password)
	s.route = d
	return ok
}

// Resolve rejects mixed private/public answers and pins a single IPv4 before the TCP dial.
func (s *outboundSession) Resolve(ctx context.Context, name string) (context.Context, net.IP, error) {
	name = strings.TrimSuffix(strings.ToLower(name), ".")
	if name == "" || name == domain.ActionHost || strings.HasSuffix(name, "."+domain.ActionHost) ||
		strings.EqualFold(name, s.origin.Hostname()) || strings.HasSuffix(name, s.suffix) {
		return ctx, nil, outbound.ErrBlockedAddress
	}
	lookup, cancel := context.WithTimeout(s.ctx, 5*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupNetIP(lookup, "ip4", name)
	if err != nil {
		return ctx, nil, err
	}
	if len(ips) == 0 {
		return ctx, nil, outbound.ErrBlockedAddress
	}
	for _, ip := range ips {
		if !domain.AllowedDestination(ip) || ip.IsPrivate() != ips[0].IsPrivate() || !ip.IsPrivate() && !outbound.Public(ip) {
			return ctx, nil, outbound.ErrBlockedAddress
		}
	}
	return ctx, net.IP(ips[0].AsSlice()), nil
}

// dial connects only to the checked numeric address. A name is retained solely for matching configured services.
func (s *outboundSession) dial(_ context.Context, _, _ string, req *socks5.Request) (net.Conn, error) {
	dst := req.DestAddr
	ip, ok := netip.AddrFromSlice(dst.IP)
	ip = ip.Unmap()
	port := uint16(dst.Port)
	if !ok || !domain.AllowedDestination(ip) || !domain.BusinessPort(port) {
		return nil, outbound.ErrBlockedAddress
	}
	// The control listener and its Traefik peer are infrastructure, even on non-standard ports.
	for _, endpoint := range []net.Addr{s.client.LocalAddr(), s.client.RemoteAddr()} {
		if tcp, ok := endpoint.(*net.TCPAddr); ok && tcp.AddrPort().Addr().Unmap() == ip {
			return nil, outbound.ErrBlockedAddress
		}
	}
	ctx, cancel := context.WithTimeout(s.ctx, 10*time.Second)
	defer cancel()
	host := ip.String()
	if dst.FQDN != "" {
		host = strings.ToLower(strings.TrimSuffix(dst.FQDN, "."))
	}
	target := net.JoinHostPort(host, strconv.Itoa(dst.Port))
	if ip.IsPrivate() {
		// Public names cannot be rebound to a LAN address, even if an app has a saved URL.
		if dst.FQDN != "" && strings.Contains(host, ".") && !strings.HasSuffix(host, ".local") && !strings.HasSuffix(host, ".internal") && !strings.HasSuffix(host, ".lan") {
			return nil, outbound.ErrBlockedAddress
		}
		if !s.route.CheckPrivate || !s.route.Serving || !s.check(ctx, s.route, target) {
			return nil, outbound.ErrBlockedAddress
		}
	} else if !outbound.Public(ip) {
		return nil, outbound.ErrBlockedAddress
	}
	// Protect the workbench even if the caller supplies its IP or a different DNS alias.
	originPort := s.origin.Port()
	if originPort == "" {
		originPort = "80"
		if s.origin.Scheme == "https" {
			originPort = "443"
		}
	}
	if originPort == strconv.Itoa(dst.Port) {
		roots, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", s.origin.Hostname())
		if err != nil || slices.Contains(roots, ip) || ip.IsPrivate() && slices.ContainsFunc(roots, netip.Addr.IsLoopback) {
			return nil, outbound.ErrBlockedAddress
		}
	}
	// Recheck after DNS and the application callback in case the instance was replaced during the handshake.
	auth := req.AuthContext.Payload
	if _, ok := s.control.outboundRoute(auth["username"], auth["password"]); !ok {
		return nil, outbound.ErrBlockedAddress
	}
	if err := s.client.SetDeadline(time.Time{}); err != nil {
		return nil, err
	}
	return (&net.Dialer{}).DialContext(ctx, "tcp4", netip.AddrPortFrom(ip, port).String())
}
