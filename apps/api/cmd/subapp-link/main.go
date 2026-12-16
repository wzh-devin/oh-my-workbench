// Command subapp-link connects a single isolated candidate to a private rehearsal network.
// Both destinations are fixed before launch. The application cannot select a destination per request.
package main

import (
	"context"
	"flag"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime/trialnet"
)

// main binds the application listener only on the trusted interface and the optional database
// listener only on the candidate interface. There is no Docker API or general proxy in this process.
func main() {
	probe := flag.Bool("probe", false, "check readiness through the ingress listener")
	flag.Parse()
	private, err := netip.ParsePrefix(os.Getenv(trialnet.SubnetEnv))
	if err != nil {
		log.Fatal(err)
	}
	addresses, err := net.InterfaceAddrs()
	if err != nil {
		log.Fatal(err)
	}
	var inner, outer netip.Addr
	for _, iface := range addresses {
		prefix, err := netip.ParsePrefix(iface.String())
		if err != nil {
			log.Fatal(err)
		}
		ip := prefix.Addr()
		if !ip.Is4() || ip.IsLoopback() {
			continue
		}
		addr := &outer
		if private.Contains(ip) {
			addr = &inner
		}
		if addr.IsValid() {
			log.Fatal("ambiguous trial network interfaces")
		}
		*addr = ip
	}
	if !inner.IsValid() || !outer.IsValid() {
		log.Fatal("missing trial network interface")
	}
	ingress := netip.AddrPortFrom(outer, trialnet.IngressPort)
	if *probe {
		client := http.Client{Transport: &http.Transport{}, Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		res, err := client.Get("http://" + ingress.String() + os.Getenv(trialnet.HealthEnv))
		if err != nil {
			log.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode < 200 || res.StatusCode >= 300 {
			log.Fatalf("unhealthy HTTP status %d", res.StatusCode)
		}
		return
	}
	// A killed worker cannot close the database path. Bound it independently of worker cleanup.
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	group, ctx := errgroup.WithContext(ctx)
	if value := os.Getenv(trialnet.PostgresEnv); value != "" {
		db, err := netip.ParseAddrPort(value)
		if err != nil || !db.Addr().Is4() || private.Contains(db.Addr()) || db.Addr() == outer || db.Port() != trialnet.PostgresPort {
			log.Fatal("invalid fixed database endpoint")
		}
		group.Go(func() error { return trialnet.Forward(ctx, netip.AddrPortFrom(inner, db.Port()), db.String()) })
	}
	group.Go(func() error { return trialnet.Forward(ctx, ingress, os.Getenv(trialnet.UpstreamEnv)) })
	if err := group.Wait(); err != nil {
		log.Fatal(err)
	}
}
