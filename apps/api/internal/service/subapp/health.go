package subapp

import (
	"context"
	"errors"
	"log/slog"
	"path/filepath"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Monitor combines deployment summaries and hourly probe counts without loading each app's detail.
func (s *Service) Monitor(ctx context.Context) (subapp_resp.MonitorResponse, error) {
	list, err := s.List(ctx)
	if err != nil {
		return subapp_resp.MonitorResponse{}, err
	}
	now := time.Now()
	rows, err := s.repo.SubApp.HealthHours(ctx, now)
	if err != nil {
		return subapp_resp.MonitorResponse{}, err
	}
	hours := make(map[int64][]subapp_resp.CheckCounts, len(list.Items))
	for _, app := range list.Items {
		hours[app.ID] = make([]subapp_resp.CheckCounts, 24)
	}
	for _, row := range rows {
		// An app created after the list was read belongs to the next snapshot.
		if buckets, exists := hours[row.AppID]; exists {
			buckets[row.Hour] = subapp_resp.CheckCounts{Total: row.Total, Passed: row.Passed}
		}
	}
	return subapp_resp.MonitorResponse{AppListResponse: list, GeneratedAt: now, Hours: hours}, nil
}

// Health returns the overview tab for the last 24 hours.
func (s *Service) Health(ctx context.Context, appID int64) (subapp_resp.HealthResponse, error) {
	_, err := s.repo.SubApp.App(ctx, appID)
	if err != nil {
		return subapp_resp.HealthResponse{}, err
	}
	now := time.Now()
	since := now.Add(-24 * time.Hour)
	result := subapp_resp.HealthResponse{GeneratedAt: now, Instance: subapp_domain.InstanceNone}
	s.publication.Lock()
	route := s.active[appID]
	s.publication.Unlock()
	if route.Endpoint.IsValid() {
		result.Instance = subapp_domain.InstanceRunning
	} else if route.Wake {
		result.Instance = subapp_domain.InstanceSleeping
	}
	total, ok, err := s.repo.SubApp.HealthRatio(ctx, appID, since)
	if err != nil {
		return result, err
	}
	result.CheckCounts = subapp_resp.CheckCounts{Total: total, Passed: ok}
	if total > 0 {
		ratio := float64(ok) / float64(total)
		result.Availability = &ratio
	}
	checks, err := s.repo.SubApp.HealthChecks(ctx, appID, 48)
	if err != nil {
		return result, err
	}
	result.Checks = make([]subapp_resp.HealthCheckResponse, 0, len(checks))
	// Oldest first, so the strip reads left to right.
	for i := len(checks) - 1; i >= 0; i-- {
		c := checks[i]
		result.Checks = append(result.Checks, subapp_resp.HealthCheckResponse{OK: c.OK, LatencyMs: c.LatencyMs, Detail: c.Detail, CheckedAt: c.CheckedAt})
	}
	// Match the list and the 24 plotted hourly buckets, including the current partial hour.
	traffic, err := s.repo.SubApp.Traffic(ctx, appID, now.Truncate(time.Hour).Add(-23*time.Hour))
	if err != nil {
		return result, err
	}
	result.Traffic = make([]subapp_resp.TrafficBucketResponse, 0, len(traffic))
	var errors, latencySum int64
	for _, row := range traffic {
		bucket := subapp_resp.TrafficBucketResponse{Bucket: row.Bucket, Requests: row.Requests, ClientErrors: row.ClientErrors, ServerErrors: row.ServerErrors, MaxLatencyMs: row.LatencyMsMax}
		if row.Requests > 0 {
			bucket.AvgLatencyMs = float64(row.LatencyMsSum) / float64(row.Requests)
		}
		result.Traffic = append(result.Traffic, bucket)
		result.Requests += row.Requests
		errors += row.ServerErrors
		latencySum += row.LatencyMsSum
		result.MaxLatencyMs = max(result.MaxLatencyMs, row.LatencyMsMax)
	}
	if result.Requests > 0 {
		rate := float64(errors) / float64(result.Requests)
		avg := float64(latencySum) / float64(result.Requests)
		result.ErrorRate, result.AvgLatencyMs = &rate, &avg
	}
	events, err := s.repo.SubApp.Events(ctx, appID, "", 8)
	if err != nil {
		return result, err
	}
	result.Events = eventViews(events)
	return result, nil
}

// RunHealth records component health separately from browser requests so a probe never wakes an application.
func (s *Service) RunHealth(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			if err := s.repo.SubApp.PruneHealthChecks(ctx, now.Add(-24*time.Hour)); err != nil {
				slog.Error("cannot prune application health history", "error", err)
			}
			rows, err := s.repo.SubApp.Live(ctx, 0)
			if err != nil {
				slog.Error("cannot read live deployments", "error", err)
				continue
			}
			for _, live := range rows {
				if live.App.Stopped {
					continue
				}
				if err := s.checkHealth(ctx, live); err != nil {
					slog.Error("cannot record application health", "app", live.App.ID, "error", err)
				}
			}
		}
	}
}

// checkHealth discards stale observations if the deployment or instance changed during the probe.
func (s *Service) checkHealth(ctx context.Context, live repository.SubAppLive) error {
	id := live.App.ID
	s.publication.Lock()
	route := s.active[id]
	s.publication.Unlock()
	if !route.Serving || route.Wake || route.DeploymentID != live.Deployment.ID {
		return nil
	}
	started := time.Now()
	check := repository.SubAppHealthCheck{ID: idgen.Next(), AppID: id, OK: true, CheckedAt: started}
	if route.Web {
		m, err := subapp_domain.ParseManifest(live.Release.Manifest)
		if err != nil {
			return err
		}
		root := filepath.Join(s.ReleaseDir(id, live.Release.Digest), m.Components.Web.Root)
		if err := appruntime.VerifyWeb(ctx, root, *m.Components, live.Release.WebDigest); err != nil {
			check.OK, check.Detail = false, "静态制品校验失败"
		}
	}
	if route.InstanceID != "" {
		instance, err := s.deployments.Do(ctx, protocol.Command[protocol.AppSpec]{Operation: protocol.Inspect, Ref: protocol.Ref{Binding: binding(live), Container: route.InstanceID}, Probe: true})
		// Store the failing stage without persisting private endpoints or raw errors.
		switch {
		case err != nil:
			check.OK, check.Detail = false, "无法读取应用实例状态"
		case !instance.Ready:
			check.OK, check.Detail = false, "应用实例未通过就绪检查"
		case instance.Endpoint != route.Endpoint.String():
			check.OK, check.Detail = false, "实例地址与当前路由不一致"
		default:
			if err := s.routes.Probe(ctx, route); err != nil {
				check.OK, check.Detail = false, "网关无法访问应用服务"
				var probe *subapp_domain.ProbeError
				if errors.As(err, &probe) {
					check.Detail = probe.Error()
				}
			}
		}
	}
	check.LatencyMs = int(time.Since(started).Milliseconds())
	s.publication.Lock()
	defer s.publication.Unlock()
	if s.active[id] != route || ctx.Err() != nil {
		return ctx.Err()
	}
	return s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		last, err := tx.SubApp.HealthChecks(ctx, id, 1)
		if err != nil {
			return err
		}
		if err := tx.SubApp.AddHealthCheck(ctx, &check); err != nil {
			return err
		}
		if len(last) > 0 && last[0].OK == check.OK {
			return nil
		}
		if !check.OK {
			return addEvent(ctx, tx, id, subapp_domain.EventHealth, subapp_domain.LevelError, check.Detail)
		}
		return addEvent(ctx, tx, id, subapp_domain.EventHealth, subapp_domain.LevelInfo, "应用健康检查通过")
	})
}
