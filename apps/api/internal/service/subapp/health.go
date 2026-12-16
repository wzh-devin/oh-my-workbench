package subapp

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Health check cadence and retention.
const (
	healthInterval  = time.Minute
	healthRetention = 7 * 24 * time.Hour
)

// Health returns the overview tab for the last 24 hours.
func (s *Service) Health(ctx context.Context, appID int64) (subapp_resp.HealthResponse, error) {
	app, err := s.repo.SubApp.App(ctx, appID)
	if err != nil {
		return subapp_resp.HealthResponse{}, err
	}
	now := time.Now()
	since := now.Add(-24 * time.Hour)
	result := subapp_resp.HealthResponse{GeneratedAt: now, Instance: subapp_domain.InstanceNone}
	if app.Runtime == subapp_domain.RuntimeDeno && app.CurrentDeploymentID != nil && !app.Stopped {
		result.Instance, result.InstanceSince = s.instanceState(appID)
	}
	total, ok, err := s.repo.SubApp.HealthRatio(ctx, appID, since)
	if err != nil {
		return result, err
	}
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
	traffic, err := s.repo.SubApp.Traffic(ctx, appID, since.Truncate(time.Hour))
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

// RunHealthChecks checks every running app once a minute until ctx ends.
func (s *Service) RunHealthChecks(ctx context.Context) {
	ticker := time.NewTicker(healthInterval)
	defer ticker.Stop()
	for {
		if err := s.checkAll(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("subapp: health check round failed", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// checkAll records one check per running app and an event whenever an app changes between healthy and failing.
func (s *Service) checkAll(ctx context.Context) error {
	live, err := s.repo.SubApp.Live(ctx, 0)
	if err != nil {
		return err
	}
	for _, item := range live {
		if item.App.Stopped {
			continue
		}
		manifest, err := decodeManifest(item.Release.Manifest)
		if err != nil {
			return err
		}
		started := time.Now()
		var detail string
		var checkErr error
		if manifest.Runtime == subapp_domain.RuntimeDeno {
			var ok bool
			if detail, ok, checkErr = s.checkServer(ctx, item.App.ID, manifest.HealthCheckPath); !ok {
				continue
			}
		} else {
			detail, checkErr = CheckStatic(s.ReleaseDir(item.App.ID, item.Release.Digest), manifest)
		}
		check := repository.SubAppHealthCheck{
			ID: idgen.Next(), AppID: item.App.ID, OK: checkErr == nil, Detail: detail,
			LatencyMs: int(time.Since(started).Milliseconds()), CheckedAt: time.Now(),
		}
		if checkErr != nil {
			check.Detail = checkErr.Error()
		}
		previous, err := s.repo.SubApp.HealthChecks(ctx, item.App.ID, 1)
		if err != nil {
			return err
		}
		if err := s.repo.SubApp.AddHealthCheck(ctx, &check); err != nil {
			return err
		}
		if len(previous) == 1 && previous[0].OK != check.OK {
			level, message := subapp_domain.LevelInfo, "健康检查恢复"
			if !check.OK {
				level, message = subapp_domain.LevelError, "健康检查失败："+check.Detail
			}
			if err := addEvent(ctx, s.repo, item.App.ID, subapp_domain.EventHealth, level, message); err != nil {
				return err
			}
		}
	}
	return s.repo.SubApp.PruneHealthChecks(ctx, time.Now().Add(-healthRetention))
}

// checkServer probes a running container. A sleeping app is not woken for a check, so ok is false then.
// A container that fails the check is dropped, so the next visit starts a fresh one.
func (s *Service) checkServer(ctx context.Context, appID int64, healthPath string) (detail string, ok bool, err error) {
	if s.runtime == nil {
		return "", false, nil
	}
	gate := s.requestGate(appID)
	if !gate.TryAcquire(1) {
		return "", false, nil
	}
	s.inst.mu.Lock()
	inst := s.inst.byApp[appID]
	s.inst.mu.Unlock()
	if inst == nil {
		gate.Release(1)
		return "", false, nil
	}
	status, err := probe(ctx, inst.container.BaseURL+healthPath)
	gate.Release(1)
	if err == nil && status < 400 {
		return fmt.Sprintf("%s 返回 %d", healthPath, status), true, nil
	}
	if err == nil {
		err = fmt.Errorf("%s 返回 %d", healthPath, status)
	}
	s.Forget(appID, inst.container.BaseURL)
	return "", true, err
}
