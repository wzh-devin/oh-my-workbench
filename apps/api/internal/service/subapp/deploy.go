package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"time"

	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// pipelineTimeout bounds one deployment pipeline, including a container's cold start.
const pipelineTimeout = 3 * time.Minute

// Deploy saves the configuration as a new version (or reuses an identical latest one) and runs the deployment.
// Configuration errors are returned before anything is recorded; pipeline failures are recorded on the deployment.
func (s *Service) Deploy(ctx context.Context, userID, appID int64, input subapp_req.DeployRequest) (subapp_resp.DeploymentResponse, error) {
	if _, busy := s.deploying.LoadOrStore(appID, struct{}{}); busy {
		return subapp_resp.DeploymentResponse{}, subapp_domain.ErrConflict
	}
	defer s.deploying.Delete(appID)
	var record repository.SubAppDeployment
	var release repository.SubAppRelease
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, appID)
		if err != nil {
			return err
		}
		if release, err = tx.SubApp.Release(ctx, appID, input.ReleaseID); err != nil {
			return err
		}
		manifest, err := decodeManifest(release.Manifest)
		if err != nil {
			return err
		}
		// The compatibility gateway must never route a component package as a legacy static site.
		if manifest.SchemaVersion == subapp_domain.SchemaV2 {
			return subapp_domain.ErrComponentsPending
		}
		latest, err := tx.SubApp.LatestConfig(ctx, appID)
		hasLatest := err == nil
		if err != nil && !errors.Is(err, subapp_domain.ErrNotFound) {
			return err
		}
		previous := map[string]string{}
		if hasLatest {
			if previous, err = s.openSecrets(latest); err != nil {
				return err
			}
		}
		draft, err := buildConfig(manifest, input.Config, previous)
		if err != nil {
			return err
		}
		configID := latest.ID
		same := false
		if hasLatest {
			if same, err = s.sameConfig(draft, latest); err != nil {
				return err
			}
		}
		if !same {
			number, err := tx.SubApp.NextNumber(ctx, "omw_sub_app_config", appID)
			if err != nil {
				return err
			}
			config, err := s.sealConfig(draft, idgen.Next(), appID, number, userID)
			if err != nil {
				return err
			}
			if err := tx.SubApp.CreateConfig(ctx, &config); err != nil {
				return err
			}
			if err := addEvent(ctx, tx, appID, subapp_domain.EventConfig, subapp_domain.LevelInfo, fmt.Sprintf("保存配置 v%d", number)); err != nil {
				return err
			}
			configID = config.ID
		}
		record, err = createDeployment(ctx, tx, app, release.ID, configID, subapp_domain.TriggerDeploy, nil, userID)
		return err
	})
	if err != nil {
		return subapp_resp.DeploymentResponse{}, err
	}
	if err := s.runPipeline(ctx, &record, release); err != nil {
		return subapp_resp.DeploymentResponse{}, err
	}
	return s.deploymentView(ctx, record)
}

// Rollback redeploys the release and config of a deployment that was live before.
func (s *Service) Rollback(ctx context.Context, userID, appID, deploymentID int64) (subapp_resp.DeploymentResponse, error) {
	if _, busy := s.deploying.LoadOrStore(appID, struct{}{}); busy {
		return subapp_resp.DeploymentResponse{}, subapp_domain.ErrConflict
	}
	defer s.deploying.Delete(appID)
	var record repository.SubAppDeployment
	var release repository.SubAppRelease
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, appID)
		if err != nil {
			return err
		}
		target, err := tx.SubApp.Deployment(ctx, appID, deploymentID)
		if err != nil {
			return err
		}
		// Only a deployment that once served traffic is a known-good target.
		if target.Status != subapp_domain.DeploymentSuperseded {
			return fmt.Errorf("%w：只能回滚到曾经上线、现已被替换的部署", subapp_domain.ErrInvalid)
		}
		if release, err = tx.SubApp.Release(ctx, appID, target.ReleaseID); err != nil {
			return err
		}
		record, err = createDeployment(ctx, tx, app, target.ReleaseID, target.ConfigID, subapp_domain.TriggerRollback, &target.ID, userID)
		return err
	})
	if err != nil {
		return subapp_resp.DeploymentResponse{}, err
	}
	if err := s.runPipeline(ctx, &record, release); err != nil {
		return subapp_resp.DeploymentResponse{}, err
	}
	return s.deploymentView(ctx, record)
}

// lockForDeployment serializes changes to serving state while a candidate owns the app.
func lockForDeployment(ctx context.Context, tx *repository.Store, appID int64) (repository.SubApp, error) {
	app, err := tx.SubApp.LockApp(ctx, appID)
	if err != nil {
		return app, err
	}
	latest, err := tx.SubApp.Deployments(ctx, appID, 1)
	if err != nil {
		return app, err
	}
	if len(latest) > 0 && latest[0].Status == subapp_domain.DeploymentRunning {
		return app, fmt.Errorf("%w：部署 #%d 仍在进行", subapp_domain.ErrConflict, latest[0].Number)
	}
	return app, nil
}

// createDeployment stores the previous route and the immutable release/config pair before any external work.
func createDeployment(ctx context.Context, tx *repository.Store, app repository.SubApp, releaseID, configID int64, trigger string, rollbackOf *int64, userID int64) (repository.SubAppDeployment, error) {
	appID := app.ID
	number, err := tx.SubApp.NextNumber(ctx, "omw_sub_app_deployment", appID)
	if err != nil {
		return repository.SubAppDeployment{}, err
	}
	record := repository.SubAppDeployment{
		ID: idgen.Next(), AppID: appID, Number: number, ReleaseID: releaseID, ConfigID: configID, Status: subapp_domain.DeploymentRunning,
		Trigger: trigger, RollbackOf: rollbackOf, Steps: json.RawMessage("[]"), DeployedBy: userID, CreatedAt: time.Now(),
	}
	record.PreviousDeploymentID = app.CurrentDeploymentID
	record.DesiredRouteVersion = fmt.Sprintf("%d/%d", appID, record.ID)
	record.Phase = subapp_domain.StepValidate
	if err := tx.SubApp.CreateDeployment(ctx, &record); err != nil {
		return record, err
	}
	verb := "开始部署"
	if trigger == subapp_domain.TriggerRollback {
		verb = "开始回滚"
	}
	return record, addEvent(ctx, tx, appID, subapp_domain.EventDeploy, subapp_domain.LevelInfo, fmt.Sprintf("%s #%d", verb, number))
}

// runPipeline validates, prepares, checks and switches traffic, recording each step.
// A stopped app can select a new version, but cannot retain a serving instance after readiness checks.
// SQLite candidates take the request gate before copying data. Other candidates drain only at the switch.
// It detaches from the request so a closed browser tab cannot leave a deployment running forever.
func (s *Service) runPipeline(parent context.Context, record *repository.SubAppDeployment, release repository.SubAppRelease) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), pipelineTimeout)
	defer cancel()
	manifest, decodeErr := decodeManifest(release.Manifest)
	server := decodeErr == nil && manifest.Runtime == subapp_domain.RuntimeDeno
	dir := s.ReleaseDir(release.AppID, release.Digest)
	var started *instance
	gate := s.requestGate(record.AppID)
	var exclusive, managed, stopped bool
	defer func() {
		if exclusive {
			gate.Release(allRequests)
		}
	}()
	steps := make([]subapp_resp.DeploymentStepResponse, 0, 4)
	stages := []struct {
		name string
		run  func() (string, error)
	}{
		{subapp_domain.StepValidate, func() (string, error) {
			if decodeErr != nil {
				return "", decodeErr
			}
			if manifest.Components != nil {
				return "", subapp_domain.ErrComponentsPending
			}
			if server && s.runtime == nil {
				return "", fmt.Errorf("%w：需要配置 SANDBOX_PROXY_URL（docker-socket-proxy）", subapp_domain.ErrRuntimeUnavailable)
			}
			return "运行档 " + manifest.Runtime, nil
		}},
		{subapp_domain.StepPrepare, func() (string, error) {
			if _, err := os.Stat(filepath.Join(dir, filepath.FromSlash(manifest.Entry))); err != nil {
				return "", fmt.Errorf("release 文件缺失：%s", manifest.Entry)
			}
			if !server {
				return fmt.Sprintf("r%d · %d 个文件", release.Number, release.FileCount), nil
			}
			live := repository.SubAppLive{Deployment: *record, Release: release}
			var err error
			if live.App, err = s.repo.SubApp.App(ctx, record.AppID); err != nil {
				return "", err
			}
			stopped = live.App.Stopped
			if live.Config, err = s.repo.SubApp.Config(ctx, record.ConfigID); err != nil {
				return "", err
			}
			var storage storageItem
			if err := json.Unmarshal(live.Config.Storage, &storage); err != nil {
				return "", err
			}
			managed = storage.Kind == subapp_domain.StorageSQLite
			if managed {
				if err := gate.Acquire(ctx, allRequests); err != nil {
					return "", fmt.Errorf("等待请求排空失败：%w", err)
				}
				exclusive = true
				if err := s.stageData(ctx, &live); err != nil {
					return "", fmt.Errorf("准备托管数据失败：%w", err)
				}
			}
			if started, err = s.launch(ctx, live); err != nil {
				return "", fmt.Errorf("容器启动失败：%w", err)
			}
			return fmt.Sprintf("r%d · 容器已启动（%s）", release.Number, s.runtime.Image()), nil
		}},
		{subapp_domain.StepHealth, func() (string, error) {
			if !server {
				return CheckStatic(dir, manifest)
			}
			detail, err := s.waitHealthy(ctx, started, manifest.HealthCheckPath)
			if err != nil || !stopped {
				return detail, err
			}
			// A manual deploy can change the selected version of a stopped app. Retire its probe
			// before promotion so the candidate cannot become a running writer or reuse its token on enable.
			if err := s.retireInstance(ctx, started.container.ID); err != nil {
				return "", fmt.Errorf("无法释放停用应用的探测实例：%w", err)
			}
			started = nil
			return detail + "，应用保持停用", nil
		}},
	}
	checkpoint := func(phase string) error {
		record.Phase = phase
		raw, err := json.Marshal(steps)
		if err != nil {
			return err
		}
		record.Steps = raw
		return s.repo.SubApp.SaveDeployment(ctx, record)
	}
	var failure, err error
	for _, stage := range stages {
		step := subapp_resp.DeploymentStepResponse{Name: stage.name, Status: subapp_domain.StepSkipped}
		if failure == nil {
			if failure = checkpoint(stage.name); failure == nil {
				begin := time.Now()
				step.Detail, failure = stage.run()
				step.Duration = time.Since(begin).Milliseconds()
			}
			step.Status = subapp_domain.StepDone
			if failure != nil {
				step.Status, step.Detail = subapp_domain.StepFailed, failure.Error()
			}
		}
		steps = append(steps, step)
	}
	last := subapp_resp.DeploymentStepResponse{Name: subapp_domain.StepSwitch, Status: subapp_domain.StepSkipped}
	if failure == nil {
		failure = checkpoint(subapp_domain.StepSwitch)
		if failure == nil && !exclusive {
			failure = gate.Acquire(ctx, allRequests)
			exclusive = failure == nil
		}
		if failure == nil {
			failure = s.switchTraffic(ctx, record, manifest.Runtime, steps, managed)
		}
		if failure == nil {
			if started != nil {
				s.replace(record.AppID, started)
			} else {
				s.stopApp(record.AppID)
			}
			s.changed(record.AppID)
			return nil
		}
		last.Status, last.Detail = subapp_domain.StepFailed, failure.Error()
	}
	// A timed-out pipeline still needs a bounded chance to persist the failure. If a commit was ambiguous,
	// the running-only update must succeed before removing a possibly live container.
	saveCtx, finish := context.WithTimeout(context.WithoutCancel(parent), 10*time.Second)
	defer finish()
	record.Steps, err = json.Marshal(append(steps, last))
	if err != nil {
		return err
	}
	now := time.Now()
	if managed {
		record.Recovery = subapp_domain.RecoveryDataRetained
	}
	record.Status, record.Error, record.FinishedAt = subapp_domain.DeploymentFailed, failure.Error(), &now
	if err := s.repo.SubApp.SaveDeployment(saveCtx, record); err != nil {
		return err
	}
	s.discard(started)
	message := fmt.Sprintf("部署 #%d 失败：%s，线上未变", record.Number, failure.Error())
	if err := addEvent(saveCtx, s.repo, record.AppID, subapp_domain.EventDeploy, subapp_domain.LevelError, message); err != nil {
		slog.Error("subapp: failed to record deployment event", "deployment", record.ID, "error", err)
	}
	return nil
}

// switchTraffic commits the final steps, the sole live pointer and retirement of the previous deployment atomically.
func (s *Service) switchTraffic(ctx context.Context, record *repository.SubAppDeployment, runtime string, steps []subapp_resp.DeploymentStepResponse, managed bool) error {
	begin := time.Now()
	live := *record
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := tx.SubApp.LockApp(ctx, record.AppID)
		if err != nil {
			return err
		}
		// Retain the last managed store across static or external-storage releases.
		if managed {
			app.DataDeploymentID = &record.ID
		}
		app.CurrentDeploymentID, app.Runtime, app.UpdatedAt = &record.ID, runtime, time.Now()
		if err := tx.SubApp.UpdateApp(ctx, &app); err != nil {
			return err
		}
		if err := tx.SubApp.SupersedeLive(ctx, app.ID, record.ID); err != nil {
			return err
		}
		now := time.Now()
		live.Status, live.FinishedAt = subapp_domain.DeploymentLive, &now
		detail := "流量已切换到新版本"
		if app.Stopped {
			detail = "已选择新版本，应用保持停用"
		}
		live.Steps, err = json.Marshal(append(steps, subapp_resp.DeploymentStepResponse{Name: subapp_domain.StepSwitch, Status: subapp_domain.StepDone, Detail: detail, Duration: now.Sub(begin).Milliseconds()}))
		if err != nil {
			return err
		}
		if err := tx.SubApp.SaveDeployment(ctx, &live); err != nil {
			return err
		}
		message := fmt.Sprintf("部署 #%d 已上线", record.Number)
		if app.Stopped {
			message = fmt.Sprintf("部署 #%d 已就绪，应用保持停用", record.Number)
		}
		return addEvent(ctx, tx, app.ID, subapp_domain.EventDeploy, subapp_domain.LevelInfo, message)
	})
	if err == nil {
		*record = live
	}
	return err
}

// RecoverDeployments reconciles interrupted compatibility pipelines without replaying candidate writes.
func (s *Service) RecoverDeployments(ctx context.Context) error {
	now := time.Now()
	records, err := s.repo.SubApp.ExpiredDeployments(ctx, now.Add(-pipelineTimeout))
	if err != nil {
		return err
	}
	for _, d := range records {
		err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
			app, err := tx.SubApp.LockApp(ctx, d.AppID)
			if err != nil {
				return err
			}
			// A legacy switch is one transaction. A different pointer needs investigation, never an inferred rollback.
			if (app.CurrentDeploymentID == nil) != (d.PreviousDeploymentID == nil) || (app.CurrentDeploymentID != nil && *app.CurrentDeploymentID != *d.PreviousDeploymentID) {
				return fmt.Errorf("subapp: inconsistent route for deployment %d", d.ID)
			}
			d.Status, d.Error, d.FinishedAt, d.Recovery = subapp_domain.DeploymentFailed, "部署进程中断，保留原入口，请核对业务数据", &now, subapp_domain.RecoveryRetained
			if err := tx.SubApp.SaveDeployment(ctx, &d); err != nil {
				return err
			}
			return addEvent(ctx, tx, d.AppID, subapp_domain.EventDeploy, subapp_domain.LevelError, fmt.Sprintf("部署 #%d：%s", d.Number, d.Error))
		})
		if err != nil && !errors.Is(err, subapp_domain.ErrConflict) {
			return err
		}
	}
	return nil
}

// CheckStatic verifies a static release can answer its health check path.
func CheckStatic(dir string, manifest subapp_domain.Manifest) (string, error) {
	target, err := url.Parse(manifest.HealthCheckPath)
	if err != nil {
		return "", fmt.Errorf("健康检查路径无效")
	}
	file := ResolveStatic(dir, manifest, target.Path)
	if file == "" {
		return "", fmt.Errorf("健康检查路径 %s 没有对应文件", manifest.HealthCheckPath)
	}
	if _, err := os.Stat(file); err != nil {
		return "", fmt.Errorf("健康检查路径 %s 无法读取", manifest.HealthCheckPath)
	}
	return manifest.HealthCheckPath + " 可访问", nil
}

// ResolveStatic maps a request path to a file of a static release, applying index.html and the SPA fallback.
// It returns "" when nothing should be served. Paths are cleaned first, so they cannot leave dir.
func ResolveStatic(dir string, manifest subapp_domain.Manifest, requestPath string) string {
	clean := path.Clean("/" + requestPath)
	candidates := []string{clean}
	if clean == "/" {
		candidates = []string{"/" + manifest.Entry}
	} else {
		candidates = append(candidates, path.Join(clean, "index.html"))
	}
	for _, candidate := range candidates {
		file := filepath.Join(dir, filepath.FromSlash(candidate))
		if info, err := os.Stat(file); err == nil && info.Mode().IsRegular() {
			return file
		}
	}
	// Client-side routes have no file; asset-looking paths still 404 so broken links stay visible.
	if manifest.SPAFallback != nil && *manifest.SPAFallback && path.Ext(clean) == "" {
		return filepath.Join(dir, filepath.FromSlash(manifest.Entry))
	}
	return ""
}

// Deployments lists an app's deployment history.
func (s *Service) Deployments(ctx context.Context, appID int64) ([]subapp_resp.DeploymentResponse, error) {
	if _, err := s.repo.SubApp.App(ctx, appID); err != nil {
		return nil, err
	}
	records, err := s.repo.SubApp.Deployments(ctx, appID, 100)
	if err != nil {
		return nil, err
	}
	names := newNumberIndex(ctx, s.repo, appID)
	items := make([]subapp_resp.DeploymentResponse, 0, len(records))
	for _, record := range records {
		view, err := names.view(record)
		if err != nil {
			return nil, err
		}
		items = append(items, view)
	}
	return items, nil
}

func (s *Service) deploymentView(ctx context.Context, record repository.SubAppDeployment) (subapp_resp.DeploymentResponse, error) {
	return newNumberIndex(ctx, s.repo, record.AppID).view(record)
}

// numberIndex resolves the release, config, deployment and user names a deployment row shows.
type numberIndex struct {
	ctx         context.Context
	repo        *repository.Store
	appID       int64
	releases    map[int64]int
	configs     map[int64]int
	deployments map[int64]int
	users       map[int64]string
}

func newNumberIndex(ctx context.Context, repo *repository.Store, appID int64) *numberIndex {
	return &numberIndex{ctx: ctx, repo: repo, appID: appID, users: map[int64]string{}}
}

func (n *numberIndex) load() error {
	if n.releases != nil {
		return nil
	}
	n.releases, n.configs, n.deployments = map[int64]int{}, map[int64]int{}, map[int64]int{}
	releases, err := n.repo.SubApp.Releases(n.ctx, n.appID)
	if err != nil {
		return err
	}
	for _, r := range releases {
		n.releases[r.ID] = r.Number
	}
	configs, err := n.repo.SubApp.Configs(n.ctx, n.appID)
	if err != nil {
		return err
	}
	for _, c := range configs {
		n.configs[c.ID] = c.Number
	}
	deployments, err := n.repo.SubApp.Deployments(n.ctx, n.appID, 1000)
	if err != nil {
		return err
	}
	for _, d := range deployments {
		n.deployments[d.ID] = d.Number
	}
	return nil
}

// view resolves the historical version numbers and exposes the persisted deployment checkpoint.
func (n *numberIndex) view(record repository.SubAppDeployment) (subapp_resp.DeploymentResponse, error) {
	if err := n.load(); err != nil {
		return subapp_resp.DeploymentResponse{}, err
	}
	name, ok := n.users[record.DeployedBy]
	if !ok {
		user, err := n.repo.User.GetByID(n.ctx, record.DeployedBy)
		if err != nil {
			return subapp_resp.DeploymentResponse{}, err
		}
		name = user.DisplayName
		if name == "" {
			name = user.Username
		}
		n.users[record.DeployedBy] = name
	}
	view := subapp_resp.DeploymentResponse{
		PreviousDeploymentID: record.PreviousDeploymentID, DesiredRouteVersion: record.DesiredRouteVersion, Phase: record.Phase, Recovery: record.Recovery,
		ID: record.ID, Number: record.Number, Status: record.Status, Trigger: record.Trigger,
		ReleaseNumber: n.releases[record.ReleaseID], ConfigNumber: n.configs[record.ConfigID],
		Error: record.Error, DeployedBy: name, CreatedAt: record.CreatedAt, FinishedAt: record.FinishedAt,
	}
	if record.RollbackOf != nil {
		view.RollbackOf = n.deployments[*record.RollbackOf]
	}
	return view, json.Unmarshal(record.Steps, &view.Steps)
}
