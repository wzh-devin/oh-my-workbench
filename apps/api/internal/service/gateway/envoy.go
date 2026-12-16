package gateway

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strconv"
	"time"

	"google.golang.org/grpc"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
)

const (
	controlAddress   = "127.0.0.1:19090"
	rehearsalAddress = "127.0.0.1:19091"
	rehearsalNode    = "omw-rehearsal"
)

// RunEnvoy maintains a loopback-only copy of live static routes. Container traffic stays on Go until
// Envoy activity, wake-up and drain signals can participate in lifecycle decisions.
func (g *Gateway) RunEnvoy(ctx context.Context) error {
	ln, err := net.Listen("tcp", controlAddress)
	if err != nil {
		return err
	}
	defer ln.Close()
	rpc := grpc.NewServer()
	ctl, err := appgateway.Register(ctx, rpc, rehearsalNode, netip.MustParseAddrPort(rehearsalAddress), g)
	if err != nil {
		return err
	}
	stopped := make(chan error, 1)
	go func() { stopped <- rpc.Serve(ln) }()
	defer rpc.Stop()
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	var last []appgateway.Deployment
	for {
		apps, err := g.repo.SubApp.Apps(ctx)
		if err == nil {
			plan := make([]appgateway.Deployment, 0, len(apps))
			for _, app := range apps {
				if !app.Stopped && app.Runtime == subapp_domain.RuntimeStatic && app.CurrentDeploymentID != nil {
					plan = append(plan, appgateway.Deployment{Host: app.Slug + g.suffix, AppID: app.ID, DeploymentID: *app.CurrentDeploymentID, Serving: true, Web: true})
				}
			}
			if last == nil || !slices.Equal(plan, last) {
				deadline, cancel := context.WithTimeout(ctx, 10*time.Second)
				err = ctl.Apply(deadline, plan, func(ctx context.Context) error { return probeStaticRoutes(ctx, plan) })
				cancel()
				if err == nil {
					last = plan
					slog.Info("gateway: Envoy rehearsal verified", "static_apps", len(plan))
				}
			}
		}
		if err != nil && ctx.Err() == nil {
			slog.Error("gateway: Envoy rehearsal reconciliation failed", "error", err)
		}
		select {
		case <-ctx.Done():
			return nil
		case err := <-stopped:
			return err
		case <-ticker.C:
		case <-g.routesChanged:
		}
	}
}

// probeStaticRoutes checks the ingress without user credentials. An ACK alone cannot confirm the selected deployment.
func probeStaticRoutes(ctx context.Context, plan []appgateway.Deployment) error {
	client := http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for _, d := range plan {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+rehearsalAddress+"/", nil)
		if err != nil {
			return err
		}
		req.Host = d.Host
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusFound || resp.Header.Get(subapp_domain.WebDeploymentHeader) != strconv.FormatInt(d.DeploymentID, 10) {
			return fmt.Errorf("gateway: route mismatch for deployment %d (HTTP %d)", d.DeploymentID, resp.StatusCode)
		}
	}
	return nil
}
