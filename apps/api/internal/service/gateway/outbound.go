package gateway

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
)

// RunOutbound accepts only the gateway peer on the private control interface.
func (g *Gateway) RunOutbound(ctx context.Context) error {
	origin, err := url.Parse(g.opts.WorkbenchOrigin)
	if err != nil {
		return err
	}
	peer, err := net.ResolveIPAddr("ip4", g.opts.TraefikHost)
	if err != nil {
		return err
	}
	addr, err := net.ResolveTCPAddr("tcp4", net.JoinHostPort(g.opts.ControlHost, strconv.Itoa(domain.ProxyControlPort)))
	if err != nil {
		return err
	}
	if !addr.IP.IsPrivate() && !addr.IP.IsLoopback() {
		return errors.New("outbound listener requires a private network address")
	}
	ln, err := net.ListenTCP("tcp4", addr)
	if err != nil {
		return err
	}
	defer ln.Close()
	stop := context.AfterFunc(ctx, func() { ln.Close() })
	defer stop()
	suffix, _, _ := strings.Cut(g.suffix, ":")
	slots := make(chan struct{}, 256)
	for {
		conn, err := ln.AcceptTCP()
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		if !conn.RemoteAddr().(*net.TCPAddr).IP.Equal(peer.IP) {
			conn.Close()
			continue
		}
		select {
		case slots <- struct{}{}:
		default:
			conn.Close()
			continue
		}
		go func() {
			defer func() { <-slots }()
			// Failed handshakes are returned on the wire. The library's errors may contain private destinations.
			if err := g.control.ServeOutbound(ctx, conn, origin, suffix, g.configuredTarget); err != nil {
				slog.Debug("application outbound session ended with an error")
			}
		}()
	}
}

// configuredTarget asks the same serving instance to confirm an exact saved destination.
// The private dispatch carries neither a browser cookie nor credentials for the service being checked.
func (g *Gateway) configuredTarget(ctx context.Context, d appgateway.Deployment, target string) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, "http://"+g.internal+domain.EgressCheckPath, nil)
	if err != nil {
		return false
	}
	req.Host = d.Host
	ticket := rand.Text()
	headers := http.Header{domain.EgressTargetHeader: {target}}
	g.dispatch.Store(ticket, browserTicket{route: d, method: req.Method, uri: domain.EgressCheckPath, headers: headers})
	defer g.dispatch.Delete(ticket)
	req.Header.Set(appgateway.TicketHeader, ticket)
	// Internal dispatch tickets must never travel through an environment proxy.
	transport := &http.Transport{DisableKeepAlives: true}
	res, err := transport.RoundTrip(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == http.StatusNoContent && res.Header.Get(domain.EgressTargetHeader) == target
}
