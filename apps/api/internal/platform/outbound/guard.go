package outbound

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"slices"
	"strings"

	"golang.org/x/net/proxy"
)

// ErrBlockedAddress reports a destination outside the public internet that no allowlist entry covers.
var ErrBlockedAddress = errors.New("destination address is not allowed")

// blockedPrefixes are non-public ranges beyond what netip classifies: CGNAT, benchmarking, 6to4 relay and NAT64.
var blockedPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("64:ff9b::/96"),
}

// GuardedDialer resolves names locally, checks every address and dials only the checked IP literal.
// Passing an IP to the next dialer keeps the check valid even through a socks5h proxy, which would
// otherwise resolve the name again on the proxy side.
type GuardedDialer struct {
	Next     proxy.ContextDialer
	Resolver *net.Resolver
	// Allowed lists private prefixes the operator opted into, such as a LAN MCP server.
	Allowed []netip.Prefix
}

// Public reports whether addr is a globally routable unicast address.
func Public(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() || addr.IsLoopback() || addr.IsLinkLocalUnicast() {
		return false
	}
	return !slices.ContainsFunc(blockedPrefixes, func(p netip.Prefix) bool { return p.Contains(addr) })
}

// permitted applies the public-address rule and the operator allowlist.
func (d GuardedDialer) permitted(addr netip.Addr) bool {
	addr = addr.Unmap()
	return Public(addr) || slices.ContainsFunc(d.Allowed, func(p netip.Prefix) bool { return p.Contains(addr) })
}

// DialContext refuses the connection unless every resolved address is permitted, then dials the first one.
func (d GuardedDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	resolver := d.Resolver
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	var addrs []netip.Addr
	if literal, parseErr := netip.ParseAddr(strings.Trim(host, "[]")); parseErr == nil {
		addrs = []netip.Addr{literal}
	} else if addrs, err = resolver.LookupNetIP(ctx, "ip", host); err != nil {
		return nil, err
	}
	// Rejecting the whole set prevents a name with one public and one private record from racing to the private one.
	if len(addrs) == 0 || slices.ContainsFunc(addrs, func(a netip.Addr) bool { return !d.permitted(a) }) {
		return nil, ErrBlockedAddress
	}
	next := d.Next
	if next == nil {
		next = &net.Dialer{}
	}
	return next.DialContext(ctx, network, net.JoinHostPort(addrs[0].Unmap().String(), port))
}
