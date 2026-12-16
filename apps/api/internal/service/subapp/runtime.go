package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sync/semaphore"
	"golang.org/x/sync/singleflight"

	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

const (
	// readyTimeout covers a cold start, including the first download of the app's remote modules.
	readyTimeout = 90 * time.Second
	// answeringGrace is how long a server that already answers may keep failing its health check.
	answeringGrace = 15 * time.Second
	sweepInterval  = time.Minute
	logTail        = 300
	redacted       = "••••••"
)

// instance is a container serving an app's live deployment from this API process.
type instance struct {
	container appruntime.Container
	idle      time.Duration
	secrets   []string
	started   time.Time
	lastUsed  atomic.Int64
}

func (i *instance) touch() { i.lastUsed.Store(time.Now().UnixNano()) }

// instances tracks the containers this process started or adopted, by app.
type instances struct {
	mu     sync.Mutex
	byApp  map[int64]*instance
	starts singleflight.Group
}

// RuntimeIssue explains why server apps cannot run here, or returns "" when they can.
func (s *Service) RuntimeIssue() string {
	if s.runtime == nil {
		return "服务器未配置 Deno 运行环境：需要 SANDBOX_PROXY_URL（docker-socket-proxy）"
	}
	return ""
}

// launch starts a container for a deployment; it is not serving traffic until registered.
func (s *Service) launch(ctx context.Context, live repository.SubAppLive) (*instance, error) {
	manifest, err := decodeManifest(live.Release.Manifest)
	if err != nil {
		return nil, err
	}
	var env []envItem
	var storage storageItem
	var egress []string
	var resources subapp_domain.Resources
	for _, pair := range []struct {
		raw  json.RawMessage
		into any
	}{{live.Config.Env, &env}, {live.Config.Storage, &storage}, {live.Config.Egress, &egress}, {live.Config.Resources, &resources}} {
		if err := json.Unmarshal(pair.raw, pair.into); err != nil {
			return nil, err
		}
	}
	secrets, err := s.openSecrets(live.Config)
	if err != nil {
		return nil, err
	}
	appID := fmt.Sprint(live.App.ID)
	cachePath := path.Join("cache", appID)
	if err := os.MkdirAll(filepath.Join(s.opts.Root, cachePath), 0o770); err != nil {
		return nil, err
	}
	var dataPath string
	vars := map[string]string{"PORT": fmt.Sprint(appruntime.ContainerPort), "OMW_APP_SLUG": live.App.Slug}
	for _, item := range env {
		vars[item.Key] = item.Value
		if item.Secret {
			vars[item.Key] = secrets[item.Key]
		}
	}
	readable, writable := []string{"/app"}, []string{}
	switch storage.Kind {
	case subapp_domain.StorageSQLite:
		if live.App.DataDeploymentID == nil {
			return nil, errors.New("缺少托管数据版本")
		}
		dataPath = dataDirectory(live.App.ID, *live.App.DataDeploymentID)
		// Docker creates a missing bind source automatically. Never let a lost store look like a new database.
		info, err := os.Lstat(filepath.Join(s.opts.Root, dataPath))
		if err != nil || !info.IsDir() {
			return nil, errors.New("托管数据目录不可用，已阻止启动")
		}
		vars["OMW_DATA_DIR"], vars["OMW_SQLITE_PATH"] = "/data", "/data/app.db"
		readable, writable = append(readable, "/data"), append(writable, "/data")
	case subapp_domain.StoragePostgres:
		vars["DATABASE_URL"] = secrets[databaseURLSecret]
	}
	var launchID string
	if s.deploymentKey != nil {
		vars[subapp_domain.DeploymentTokenEnv], launchID, err = s.issueDeployment(live.Deployment)
		if err != nil {
			return nil, err
		}
	}
	containerEnv := []string{"DENO_DIR=/deno-dir", "DENO_NO_UPDATE_CHECK=1", "HOME=/tmp"}
	readableEnv := map[string]bool{}
	for key, value := range vars {
		containerEnv = append(containerEnv, key+"="+value)
		readableEnv[key] = true
	}
	// An optional variable left empty must read as undefined, not throw, so every declared key is readable.
	for _, decl := range manifest.Env {
		readableEnv[decl.Key] = true
	}
	keys := slices.Sorted(maps.Keys(readableEnv))
	// Deno permissions are the second wall inside the container: only the declared variables, the egress allowlist
	// and the data directory are reachable. Subprocesses, FFI and system information stay denied.
	listen := fmt.Sprintf("0.0.0.0:%d", appruntime.ContainerPort)
	cmd := []string{
		"serve", "--host", "0.0.0.0", "--port", fmt.Sprint(appruntime.ContainerPort), "--no-prompt",
		"--allow-net=" + strings.Join(append([]string{listen}, egress...), ","),
		"--allow-env=" + strings.Join(keys, ","),
		"--allow-read=" + strings.Join(readable, ","),
		fmt.Sprintf("--v8-flags=--max-old-space-size=%d", max(resources.MemoryMiB*3/4, 64)),
	}
	if len(writable) > 0 {
		cmd = append(cmd, "--allow-write="+strings.Join(writable, ","))
	}
	cmd = append(cmd, "/app/"+manifest.Entry)
	container, err := s.runtime.Start(ctx, appruntime.Spec{
		AppID: live.App.ID, DeploymentID: live.Deployment.ID, Name: fmt.Sprintf("omw-app-%s-%d", live.App.Slug, live.Deployment.ID),
		ReleasePath: path.Join("releases", appID, live.Release.Digest), DataPath: dataPath, CachePath: cachePath,
		LaunchID: launchID, Cmd: cmd, Env: containerEnv, MemoryMiB: resources.MemoryMiB, CPUMilli: resources.CPUMilli,
	})
	if err != nil {
		return nil, err
	}
	inst := newInstance(container, resources, secrets)
	if err := s.repo.SubApp.TrackInstance(ctx, container.ID, live.Deployment.ID, subapp_domain.RuntimeDeno, container.Created); err != nil {
		s.discard(inst)
		return nil, err
	}
	return inst, nil
}

// newInstance wraps a container with the values its logs must not show.
func newInstance(container appruntime.Container, resources subapp_domain.Resources, secrets map[string]string) *instance {
	inst := &instance{container: container, idle: time.Duration(resources.IdleMinutes) * time.Minute, started: time.Now()}
	for _, value := range secrets {
		// Very short values would blank out ordinary words in the logs.
		if len(value) >= 4 {
			inst.secrets = append(inst.secrets, value)
		}
	}
	inst.touch()
	return inst
}

// waitHealthy polls the health check path until it answers below 400; on timeout the error carries the last log lines.
func (s *Service) waitHealthy(ctx context.Context, inst *instance, healthPath string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, readyTimeout)
	defer cancel()
	started := time.Now()
	lastErr := errors.New("没有响应")
	var failingSince time.Time
	for {
		status, err := probe(ctx, inst.container.BaseURL+healthPath)
		if err == nil && status < 400 {
			return fmt.Sprintf("%s 返回 %d，用时 %.1f 秒", healthPath, status, time.Since(started).Seconds()), nil
		}
		if err == nil {
			lastErr = fmt.Errorf("%s 返回 %d", healthPath, status)
			// A server that answers is up; one that keeps answering with errors is not going to recover by waiting.
			if failingSince.IsZero() {
				failingSince = time.Now()
			} else if time.Since(failingSince) > answeringGrace {
				return "", fmt.Errorf("健康检查持续失败（%v）%s", lastErr, s.logExcerpt(inst))
			}
		} else {
			failingSince = time.Time{}
			lastErr = err
			// A container that exited will never answer; report it now instead of after the timeout.
			if _, alive, findErr := s.runtime.Find(ctx, inst.container.DeploymentID); findErr == nil && !alive {
				return "", fmt.Errorf("容器启动后退出%s", s.logExcerpt(inst))
			}
		}
		select {
		case <-ctx.Done():
			return "", fmt.Errorf("%d 秒内未通过健康检查（%v）%s", int(readyTimeout.Seconds()), lastErr, s.logExcerpt(inst))
		case <-time.After(500 * time.Millisecond):
		}
	}
}

// Only the selected container may answer a readiness check, never an environment proxy or redirect target.
var healthClient = http.Client{
	Transport:     &http.Transport{DisableKeepAlives: true},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// probe sends one health request without following application-controlled redirects.
func probe(ctx context.Context, target string) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return 0, err
	}
	resp, err := healthClient.Do(req)
	if err != nil {
		return 0, errors.New("无法连接")
	}
	resp.Body.Close()
	return resp.StatusCode, nil
}

// logExcerpt appends the container's last lines to a failure message, so a crash on start is visible in the deployment.
func (s *Service) logExcerpt(inst *instance) string {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	lines, err := s.runtime.Logs(ctx, inst.container.ID, 12)
	if err != nil || len(lines) == 0 {
		return ""
	}
	texts := make([]string, 0, len(lines))
	for _, line := range lines {
		texts = append(texts, redact(line.Text, inst.secrets))
	}
	return "。最近日志：\n" + strings.Join(texts, "\n")
}

// replace makes an instance serve its app and removes the container it took over from.
// A request may already have adopted the same container, so a previous entry for it is not removed.
func (s *Service) replace(appID int64, inst *instance) {
	s.inst.mu.Lock()
	previous := s.inst.byApp[appID]
	s.inst.byApp[appID] = inst
	s.inst.mu.Unlock()
	if previous != nil && previous.container.ID != inst.container.ID {
		s.discard(previous)
	}
}

// retireInstance removes exactly the selected container before recording its retirement.
// A failed Docker operation must leave the instance visible for reconciliation.
func (s *Service) retireInstance(ctx context.Context, id string) error {
	if err := s.runtime.Remove(ctx, id); err != nil {
		return err
	}
	return s.repo.SubApp.RetireInstance(ctx, id)
}

// discard releases a superseded or failed instance even if the initiating request has ended.
func (s *Service) discard(inst *instance) {
	if inst == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := s.retireInstance(ctx, inst.container.ID); err != nil {
		slog.Warn("subapp: failed to retire instance", "container", inst.container.ID, "error", err)
	}
}

// Forget drops an app's instance when its container stopped answering, so the next request starts a new one.
func (s *Service) Forget(appID int64, containerBaseURL string) {
	gate := s.requestGate(appID)
	if !gate.TryAcquire(allRequests) {
		return
	}
	defer gate.Release(allRequests)
	s.inst.mu.Lock()
	inst := s.inst.byApp[appID]
	if inst == nil || inst.container.BaseURL != containerBaseURL {
		s.inst.mu.Unlock()
		return
	}
	delete(s.inst.byApp, appID)
	s.inst.mu.Unlock()
	s.discard(inst)
}

// forget drops the instance entry of a container that is being removed.
func (s *Service) forget(appID int64, containerID string) {
	s.inst.mu.Lock()
	defer s.inst.mu.Unlock()
	if inst := s.inst.byApp[appID]; inst != nil && inst.container.ID == containerID {
		delete(s.inst.byApp, appID)
	}
}

// stopApp removes the app's container, if this process runs one.
func (s *Service) stopApp(appID int64) {
	if s.runtime == nil {
		return
	}
	s.inst.mu.Lock()
	inst := s.inst.byApp[appID]
	delete(s.inst.byApp, appID)
	s.inst.mu.Unlock()
	s.discard(inst)
}

// A request holds one permit through the final response byte. A switch needs the entire gate.
const allRequests = 1 << 30

// requestGate coordinates cold starts, streams and exclusive switches for one app on the compatibility gateway.
func (s *Service) requestGate(appID int64) *semaphore.Weighted {
	if existing, ok := s.gates.Load(appID); ok {
		return existing.(*semaphore.Weighted)
	}
	gate, _ := s.gates.LoadOrStore(appID, semaphore.NewWeighted(allRequests))
	return gate.(*semaphore.Weighted)
}

// stopDeployment also handles a writer that survived a restart and has not yet been adopted.
func (s *Service) stopDeployment(ctx context.Context, appID, deploymentID int64) error {
	// A failed Docker removal must not leave the stale instance in the warm path after re-enabling.
	s.inst.mu.Lock()
	if inst := s.inst.byApp[appID]; inst != nil && inst.container.DeploymentID == deploymentID {
		delete(s.inst.byApp, appID)
	}
	s.inst.mu.Unlock()

	found, ok, err := s.runtime.Find(ctx, deploymentID)
	if err != nil {
		return err
	}
	if ok {
		if found.AppID != appID {
			return errors.New("实例与应用不匹配")
		}
		return s.retireInstance(ctx, found.ID)
	}
	return nil
}

// UpstreamLease holds an in-flight request permit and reports whether authentication preceded a cold start.
type UpstreamLease struct {
	Address string
	Cold    bool
	Release func()
}

// Upstream acquires the live container through the end of proxying. Callers must release it even on disconnect.
func (s *Service) Upstream(ctx context.Context, appID, deploymentID int64) (UpstreamLease, error) {
	gate := s.requestGate(appID)
	if !gate.TryAcquire(1) {
		return UpstreamLease{}, subapp_domain.ErrDraining
	}
	lease, err := s.wake(ctx, appID, deploymentID)
	if err != nil {
		gate.Release(1)
		return UpstreamLease{}, err
	}
	lease.Release = func() {
		s.inst.mu.Lock()
		if current := s.inst.byApp[appID]; current != nil && current.container.DeploymentID == deploymentID {
			current.touch()
		}
		s.inst.mu.Unlock()
		gate.Release(1)
	}
	return lease, nil
}

// wake coalesces concurrent cold starts of an active deployment under a shared request permit.
func (s *Service) wake(ctx context.Context, appID, deploymentID int64) (UpstreamLease, error) {
	if s.runtime == nil {
		return UpstreamLease{}, subapp_domain.ErrRuntimeUnavailable
	}
	s.inst.mu.Lock()
	inst := s.inst.byApp[appID]
	s.inst.mu.Unlock()
	if inst != nil && inst.container.DeploymentID == deploymentID {
		inst.touch()
		return UpstreamLease{Address: inst.container.BaseURL}, nil
	}
	result, err, _ := s.inst.starts.Do(fmt.Sprint(deploymentID), func() (any, error) {
		// The start outlives the first visitor's request so that a closed tab does not waste the cold start.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), readyTimeout+30*time.Second)
		defer cancel()
		items, err := s.repo.SubApp.Live(ctx, appID)
		if err != nil {
			return nil, err
		}
		if len(items) == 0 || items[0].App.Stopped || items[0].Deployment.ID != deploymentID {
			return nil, subapp_domain.ErrNotDeployed
		}
		live := items[0]
		inst, err := s.adoptOrLaunch(ctx, live)
		if err != nil {
			return nil, err
		}
		s.replace(appID, inst)
		return inst.container.BaseURL, nil
	})
	if err != nil {
		return UpstreamLease{}, err
	}
	return UpstreamLease{Address: result.(string), Cold: true}, nil
}

// adoptOrLaunch reuses a container another API process or an earlier run left for this deployment, or starts one.
func (s *Service) adoptOrLaunch(ctx context.Context, live repository.SubAppLive) (*instance, error) {
	found, ok, err := s.runtime.Find(ctx, live.Deployment.ID)
	if err != nil {
		return nil, err
	}
	if ok && found.AppID != live.App.ID {
		return nil, subapp_domain.ErrConflict
	}
	// Never adopt a leftover instance sealed before a stop. A legacy instance without a token keeps serving
	// regular requests and receives no internal access until its next normal launch.
	if ok && found.LaunchID != "" && !strings.HasPrefix(found.LaunchID, strconv.FormatInt(live.Deployment.CredentialGeneration, 10)+".") {
		if err := s.stopDeployment(ctx, live.App.ID, live.Deployment.ID); err != nil {
			return nil, err
		}
		ok = false
	}
	if ok {
		var resources subapp_domain.Resources
		if err := json.Unmarshal(live.Config.Resources, &resources); err != nil {
			return nil, err
		}
		secrets, err := s.openSecrets(live.Config)
		if err != nil {
			return nil, err
		}
		if err := s.repo.SubApp.TrackInstance(ctx, found.ID, live.Deployment.ID, subapp_domain.RuntimeDeno, found.Created); err != nil {
			return nil, err
		}
		return newInstance(found, resources, secrets), nil
	}
	manifest, err := decodeManifest(live.Release.Manifest)
	if err != nil {
		return nil, err
	}
	inst, err := s.launch(ctx, live)
	if err != nil {
		return nil, err
	}
	if _, err := s.waitHealthy(ctx, inst, manifest.HealthCheckPath); err != nil {
		s.discard(inst)
		return nil, err
	}
	if err := addEvent(ctx, s.repo, live.App.ID, subapp_domain.EventControl, subapp_domain.LevelInfo, "收到访问，应用已启动"); err != nil {
		slog.Warn("subapp: failed to record start event", "app", live.App.ID, "error", err)
	}
	return inst, nil
}

// RunRuntime reconciles interrupted deployments even on nodes without container support.
func (s *Service) RunRuntime(ctx context.Context) {
	ticker := time.NewTicker(sweepInterval)
	defer ticker.Stop()
	for {
		if err := s.RecoverDeployments(ctx); err != nil && ctx.Err() == nil {
			slog.Error("subapp: deployment recovery failed", "error", err)
		} else if s.runtime != nil {
			if err := s.sweep(ctx); err != nil && ctx.Err() == nil {
				slog.Warn("subapp: runtime sweep failed", "error", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// sweep releases idle or retired instances only after confirming ownership in this database.
func (s *Service) sweep(ctx context.Context) error {
	now := time.Now()
	s.inst.mu.Lock()
	idle := make(map[int64]*instance)
	for appID, inst := range s.inst.byApp {
		if inst.idle > 0 && now.Sub(time.Unix(0, inst.lastUsed.Load())) > inst.idle && s.requestGate(appID).TryAcquire(allRequests) {
			idle[appID] = inst
			delete(s.inst.byApp, appID)
		}
	}
	s.inst.mu.Unlock()
	for appID, inst := range idle {
		s.discard(inst)
		s.requestGate(appID).Release(allRequests)
		if err := addEvent(ctx, s.repo, appID, subapp_domain.EventControl, subapp_domain.LevelInfo, "空闲超时，应用已休眠，下次访问时自动启动"); err != nil {
			slog.Warn("subapp: cannot record idle event", "error", err)
		}
	}
	containers, err := s.runtime.List(ctx)
	if err != nil {
		return err
	}
	for _, container := range containers {
		// Shared Docker hosts may contain another installation's containers with the same managed-by label.
		d, err := s.repo.SubApp.Deployment(ctx, container.AppID, container.DeploymentID)
		if errors.Is(err, subapp_domain.ErrNotFound) {
			continue
		}
		if err != nil {
			return err
		}
		remove := d.Status == subapp_domain.DeploymentFailed || d.Status == subapp_domain.DeploymentSuperseded
		if d.Status == subapp_domain.DeploymentLive {
			app, err := s.repo.SubApp.App(ctx, d.AppID)
			if err != nil {
				return err
			}
			remove = app.Stopped
		}
		if remove && s.requestGate(container.AppID).TryAcquire(allRequests) {
			s.forget(container.AppID, container.ID)
			s.discard(&instance{container: container})
			s.requestGate(container.AppID).Release(allRequests)
		}
	}
	return nil
}

// Logs returns the recent output of the app's container, with every secret value of its config masked.
func (s *Service) Logs(ctx context.Context, appID int64) (subapp_resp.LogsResponse, error) {
	items, err := s.repo.SubApp.Live(ctx, appID)
	if err != nil {
		return subapp_resp.LogsResponse{}, err
	}
	if len(items) == 0 {
		if _, err := s.repo.SubApp.App(ctx, appID); err != nil {
			return subapp_resp.LogsResponse{}, err
		}
		return subapp_resp.LogsResponse{State: subapp_domain.InstanceNone, Lines: []subapp_resp.LogLineResponse{}}, nil
	}
	live := items[0]
	result := subapp_resp.LogsResponse{State: subapp_domain.InstanceSleeping, Lines: []subapp_resp.LogLineResponse{}}
	if live.App.Runtime == subapp_domain.RuntimeStatic || s.runtime == nil {
		result.State = subapp_domain.InstanceNone
		return result, nil
	}
	found, ok, err := s.runtime.Find(ctx, live.Deployment.ID)
	if err != nil || !ok {
		return result, err
	}
	secrets, err := s.openSecrets(live.Config)
	if err != nil {
		return result, err
	}
	masked := newInstance(found, subapp_domain.Resources{}, secrets).secrets
	lines, err := s.runtime.Logs(ctx, found.ID, logTail)
	if err != nil {
		return result, err
	}
	result.State, result.StartedAt = subapp_domain.InstanceRunning, &found.Created
	for _, line := range lines {
		result.Lines = append(result.Lines, subapp_resp.LogLineResponse{Time: line.Time, Stream: line.Stream, Text: redact(line.Text, masked)})
	}
	return result, nil
}

// instanceState reports whether this process currently serves the app from a container.
func (s *Service) instanceState(appID int64) (string, *time.Time) {
	if s.runtime == nil {
		return subapp_domain.InstanceNone, nil
	}
	s.inst.mu.Lock()
	defer s.inst.mu.Unlock()
	if inst, ok := s.inst.byApp[appID]; ok {
		return subapp_domain.InstanceRunning, &inst.started
	}
	return subapp_domain.InstanceSleeping, nil
}

// Mask signed tokens even after restart or rotation, when the original instance secrets are unavailable.
var signedToken = regexp.MustCompile(`eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+`)

// redact masks signed credentials and configured secrets before logs enter the UI or deployment history.
func redact(text string, secrets []string) string {
	text = signedToken.ReplaceAllString(text, redacted)
	for _, secret := range secrets {
		text = strings.ReplaceAll(text, secret, redacted)
	}
	return text
}
