package subapp

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"time"

	req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
	"github.com/google/go-containerregistry/pkg/name"
)

// buildEnabled limits external sources to node-approved installations.
func (s *Service) buildEnabled(app repository.SubApp) bool {
	return s.opts.BuilderSocket != "" && slices.Contains(s.opts.BuilderApps, app.Slug) && (!app.FromMarket() || s.installedSystem(app) != nil)
}

// configuredSource prefers a saved binding and resolves the default system path on the current node.
func (s *Service) configuredSource(app repository.SubApp) (domain.ContainerSource, error) {
	var source domain.ContainerSource
	if len(app.BuildSource) > 0 {
		if err := json.Unmarshal(app.BuildSource, &source); err != nil {
			return source, err
		}
	} else if system := s.installedSystem(app); system != nil && system.SourceRoot != "" {
		source = domain.ContainerSource{Kind: domain.SourceLocal, Root: system.SourceRoot}
	} else if app.DisplaySource == domain.SourceBuild {
		// A saved binding takes precedence over similarly named projects in other directories.
		if app.LegacyProject != nil {
			legacy, _ := legacyStaticSource(app)
			return legacy, nil
		}
		source.Kind = domain.SourceBuild
	}
	return source, nil
}

// SaveSource validates the project before changing the binding, without starting a build.
func (s *Service) SaveSource(ctx context.Context, id int64, in req.SourceRequest) error {
	source := *in.Source
	if source.Kind == domain.SourceBuild {
		if source.WorkspaceID <= 0 || !projectPath(source.Root) || len(source.Root) > 256 {
			return fmt.Errorf("%w：请选择工作区并填写有效的项目相对路径", domain.ErrInvalid)
		}
		if source.Repository != "" || source.Branch != "" || source.Image != "" || source.Port != 0 || source.Health != "" {
			return domain.ErrInvalid
		}
		app, err := s.repo.SubApp.App(ctx, id)
		if err != nil {
			return err
		}
		current, err := s.checkedSource(app, in.Version)
		if err != nil {
			return err
		}
		if current.Source.Kind != domain.SourceBuild {
			return domain.ErrInvalid
		}
		// Verify the project identity before locking the app. No code runs during validation.
		plan := buildPlan{input: domain.NodeBuild{Slug: app.Slug, Source: source}}
		if err = s.previewBuild(ctx, app, &plan); err != nil {
			return err
		}
	} else if err := source.Validate(); err != nil {
		return err
	}
	if source.Kind == domain.SourceLocal {
		// Validate on the node that owns the filesystem, without holding a database lock during I/O.
		app, err := s.repo.SubApp.App(ctx, id)
		if err != nil {
			return err
		}
		if !s.buildEnabled(app) || app.Version != in.Version {
			return domain.ErrConflict
		}
		probe, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		result, err := s.nodeRequest(probe, domain.NodeValidate, domain.NodeBuild{Slug: app.Slug, Source: source}, nil)
		if err != nil {
			return err
		}
		source.Root = result.Root
	}
	return s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		if app.Version != in.Version || source.Kind != domain.SourceBuild && !s.buildEnabled(app) {
			return domain.ErrConflict
		}
		if source.Kind == domain.SourceImage {
			ref, _ := name.ParseReference(source.Image, name.StrictValidation)
			if !slices.Contains(s.opts.Registry.Repositories, ref.Context().Name()) {
				return fmt.Errorf("%w：镜像仓库未获准", domain.ErrInvalid)
			}
		}
		app.BuildSource, err = json.Marshal(source)
		if err != nil {
			return err
		}
		app.UpdatedAt = time.Now()
		return tx.SubApp.UpdateApp(ctx, &app)
	})
}

// nodeRequest sends a bounded request over the operator-owned Unix socket, never to a browser-supplied host.
func (s *Service) nodeRequest(ctx context.Context, path string, input domain.NodeBuild, progress chan<- string) (domain.NodeResult, error) {
	var result domain.NodeResult
	body := input.Archive
	if path != domain.NodeBuildWorkspace {
		var err error
		body, err = json.Marshal(input)
		if err != nil {
			return result, err
		}
	}
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", s.opts.BuilderSocket)
	}}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://builder/"+path, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	if path == domain.NodeBuildWorkspace {
		request.Header.Set("X-App-Slug", input.Slug)
		request.Header.Set("Content-Type", "application/x-tar")
	}
	if progress != nil {
		request.Header.Set("Accept", domain.NodeProgressStream)
	}
	response, err := transport.RoundTrip(request)
	if err != nil {
		return result, fmt.Errorf("%w：构建节点未响应，请检查节点状态", domain.ErrCatalog)
	}
	defer response.Body.Close()
	// A legacy node returns just the final JSON object. A truncated event stream must never count as a result.
	decoder := json.NewDecoder(io.LimitReader(response.Body, 4<<20))
	for {
		result = domain.NodeResult{}
		if response.StatusCode != http.StatusOK || decoder.Decode(&result) != nil || len(result.Progress) > 256 || strings.ContainsAny(result.Progress, "\r\n") || (result.Progress != "" && progress == nil) {
			return result, fmt.Errorf("%w：构建节点拒绝请求或响应无效", domain.ErrCatalog)
		}
		if result.Progress == "" {
			break
		}
		progress <- result.Progress
	}
	if result.Error != "" {
		return result, fmt.Errorf("%w：%s", domain.ErrInvalid, result.Error)
	}
	if path == domain.NodeValidate {
		input.Source.Root = result.Root
		return result, input.Source.Validate()
	}
	if input.Revision != "" && result.Revision != input.Revision {
		return result, domain.ErrConflict
	}
	input.Revision = result.Revision
	if !input.ValidRevision() {
		return result, fmt.Errorf("%w：版本标识无效", domain.ErrInvalid)
	}
	return result, nil
}

// checkedSource guards stale UI actions and reconstructs the server-owned source.
func (s *Service) checkedSource(app repository.SubApp, version int) (domain.NodeBuild, error) {
	input := domain.NodeBuild{Slug: app.Slug}
	if app.Version != version {
		return input, domain.ErrConflict
	}
	source, err := s.configuredSource(app)
	if err != nil {
		return input, err
	}
	if source.Kind == "" {
		return input, domain.ErrConflict
	}
	input.Source = source
	if input.Source.Kind == domain.SourceBuild {
		if s.opts.WorkspaceStorage == nil {
			return input, domain.ErrWorkspaceSource
		}
		return input, nil
	}
	if !s.buildEnabled(app) {
		return input, domain.ErrConflict
	}
	// Earlier local sources stored a relative suffix without an explicit checkout.
	if input.Source.Kind == domain.SourceLocal && !strings.HasPrefix(input.Source.Root, "/") {
		return input, fmt.Errorf("%w：请重新设置本地源码的绝对路径", domain.ErrInvalid)
	}
	return input, nil
}

// CheckSource hashes workspace content or checks the external ref without registering or publishing a release.
func (s *Service) CheckSource(ctx context.Context, id int64, version int) (string, error) {
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return "", err
	}
	input, err := s.checkedSource(app, version)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if input.Source.Kind == domain.SourceBuild {
		plan := buildPlan{input: input}
		err = s.previewWorkspace(ctx, app, &plan)
		return plan.input.Revision, err
	}
	result, err := s.nodeRequest(ctx, domain.NodeCheck, input, nil)
	return result.Revision, err
}

// Builds lists the last ten attempts, including work that outlived the page.
func (s *Service) Builds(ctx context.Context, id int64) ([]repository.SubAppBuild, error) {
	return s.repo.SubAppBuild.Builds(ctx, id)
}

// buildPlan holds the reviewed runtime config in memory only. The node and job history receive only the source.
type buildPlan struct {
	input          domain.NodeBuild
	base           repository.SubAppRelease
	upgrade        req.UpgradeRequest
	manifest       domain.Manifest
	sameConfig     bool
	releaseVersion string
}

// buildPlan pins the application and deployment that may be replaced by this attempt.
func (s *Service) buildPlan(ctx context.Context, id int64, version int) (repository.SubApp, buildPlan, error) {
	var plan buildPlan
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return app, plan, err
	}
	plan.input, err = s.checkedSource(app, version)
	if err != nil {
		return app, plan, err
	}
	plan.upgrade.Version = app.Version
	if app.CurrentDeploymentID != nil {
		live, err := s.repo.SubApp.Live(ctx, id)
		if err != nil {
			return app, plan, err
		}
		if len(live) != 1 || live[0].Deployment.ID != *app.CurrentDeploymentID {
			return app, plan, domain.ErrConflict
		}
		plan.base = live[0].Release
		plan.upgrade.ConfigID, plan.upgrade.DeploymentID = live[0].Config.ID, live[0].Deployment.ID
	}
	return app, plan, nil
}

// previewBuild reads the selected snapshot without creating a job, pulling an image or executing project code.
func (s *Service) previewBuild(ctx context.Context, app repository.SubApp, plan *buildPlan) error {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if plan.input.Source.Kind == domain.SourceBuild {
		return s.previewWorkspace(ctx, app, plan)
	}
	result, err := s.nodeRequest(ctx, domain.NodePreview, plan.input, nil)
	if err != nil {
		return err
	}
	plan.input.Revision = result.Revision
	if plan.input.Source.Kind == domain.SourceImage {
		plan.manifest, err = imageManifest(app, plan.base, plan.input)
		return err
	}
	if result.Manifest == nil || result.Manifest.Components == nil || result.Manifest.Components.API == nil {
		return fmt.Errorf("%w：构建节点未返回运行声明", domain.ErrCatalog)
	}
	plan.manifest = *result.Manifest
	return nil
}

// matchesPreview compares static manifests directly and ignores only generated container image identities and inferred actions.
func matchesPreview(preview, actual domain.Manifest) bool {
	if actual.Components.API == nil || preview.Components.API == nil {
		return reflect.DeepEqual(preview, actual)
	}
	components := *actual.Components
	api := *components.API
	api.Image = preview.Components.API.Image
	components.API = &api
	actual.Components = &components
	// Image labels can bind operations only to scopes already declared by the project.
	if len(preview.Actions) == 0 {
		actual.Actions = nil
	}
	return reflect.DeepEqual(preview, actual)
}

// BuildDraft prepares the editor against the target source, even before its first release.
func (s *Service) BuildDraft(ctx context.Context, id int64, version int) (resp.BuildDraftResponse, error) {
	var draft resp.BuildDraftResponse
	app, plan, err := s.buildPlan(ctx, id, version)
	if err != nil {
		return draft, err
	}
	if err = s.previewBuild(ctx, app, &plan); err != nil {
		return draft, err
	}
	draft.Revision, draft.Manifest = plan.input.Revision, plan.manifest
	draft.DraftSettings, err = s.draftSettings(ctx, id, plan.upgrade.ConfigID, plan.manifest)
	if err != nil {
		return draft, err
	}
	if draft.Base != nil && draft.Base.Live {
		previous, err := domain.ParseManifest(plan.base.Manifest)
		if err != nil {
			return draft, err
		}
		draft.Reuse = matchesPreview(plan.manifest, previous)
	}
	return draft, nil
}

// StartBuild pins workspace files and validates reviewed settings before reserving the build slot.
func (s *Service) StartBuild(ctx context.Context, user, id int64, in req.ContainerBuildRequest) (repository.SubAppBuild, error) {
	var job repository.SubAppBuild
	app, plan, err := s.buildPlan(ctx, id, in.Version)
	if err != nil {
		return job, err
	}
	if err = s.checkBuildVersion(ctx, id, in.ReleaseVersion); err != nil {
		return job, err
	}
	if in.Publish && in.ExpectedConfigID != 0 && in.ExpectedConfigID != plan.upgrade.ConfigID {
		return job, domain.ErrConflict
	}
	plan.releaseVersion = in.ReleaseVersion
	plan.input.Revision = in.Revision
	if in.Revision != "" && !plan.input.ValidRevision() {
		return job, domain.ErrInvalid
	}
	if in.Reviewed != nil && (!in.Publish || in.Revision == "") {
		return job, domain.ErrInvalid
	}
	if in.Reviewed != nil || plan.input.Source.Kind == domain.SourceBuild {
		// Re-read the pinned contract server-side. Never trust a client-supplied manifest.
		if err = s.previewBuild(ctx, app, &plan); err != nil {
			return job, err
		}
	}
	if review := in.Reviewed; review != nil {
		draft, latest, err := s.validateConfig(ctx, s.repo, id, plan.manifest, review.BaseID, review.Config)
		if err != nil {
			return job, err
		}
		if !app.Stopped && latest.ID != 0 && latest.ID == plan.upgrade.ConfigID {
			plan.sameConfig, err = s.sameConfig(draft, latest)
			if err != nil {
				return job, err
			}
		}
		plan.upgrade.Reviewed = review
	}
	source, err := json.Marshal(plan.input.Source)
	if err != nil {
		return job, err
	}
	job = repository.SubAppBuild{ID: idgen.Next(), AppID: id, Revision: plan.input.Revision, Phase: domain.BuildResolving, Source: source, Publish: in.Publish, CreatedAt: time.Now()}
	if err = s.repo.SubAppBuild.CreateBuild(ctx, &job); err != nil {
		return job, err
	}
	s.builds.Go(func() { s.runBuild(user, app, job, plan) })
	return job, nil
}

// WaitForBuilds drains background publications before closing database connections.
func (s *Service) WaitForBuilds() { s.builds.Wait() }

// runBuild persists safe stage summaries. Only an explicit publish request can cross into deployment.
func (s *Service) runBuild(user int64, app repository.SubApp, job repository.SubAppBuild, plan buildPlan) {
	ctx, cancel := context.WithTimeout(s.opts.Parent, 25*time.Minute)
	defer cancel()
	// StartBuild returns the original steps to the HTTP handler while the worker records events.
	job.Steps = slices.Clone(job.Steps)
	err := s.assemble(ctx, user, app, &job, plan)
	if err != nil {
		job.Phase, job.Message = domain.BuildFailed, "构建或发布失败，请检查节点和部署记录"
		if errors.Is(err, domain.ErrVersionTaken) || errors.Is(err, domain.ErrInvalid) || errors.Is(err, domain.ErrConflict) || errors.Is(err, domain.ErrCatalog) || errors.Is(err, domain.ErrManifestInvalid) || errors.Is(err, domain.ErrComponentsPending) || errors.Is(err, domain.ErrDraining) {
			job.Message = err.Error()
		}
		slog.Warn("application build failed", "id", job.ID, "error", err)
	}
	now := time.Now()
	job.FinishedAt = &now
	finish, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	if err := s.repo.SubAppBuild.SaveBuild(finish, &job); err != nil {
		slog.Error("save build result", "id", job.ID, "error", err)
	}
}

// buildOnNode batches progress writes independently of Docker output bursts. Only this goroutine mutates the job.
func (s *Service) buildOnNode(ctx context.Context, input domain.NodeBuild, job *repository.SubAppBuild) (domain.NodeResult, error) {
	events := make(chan string, 16)
	var result domain.NodeResult
	var err error
	go func() {
		defer close(events)
		operation := domain.NodeBuildSource
		if input.Source.Kind == domain.SourceBuild {
			operation = domain.NodeBuildWorkspace
		}
		result, err = s.nodeRequest(ctx, operation, input, events)
	}()
	ticker := time.NewTicker(350 * time.Millisecond)
	defer ticker.Stop()
	pending := false
	for {
		select {
		case message, open := <-events:
			if !open {
				// The next phase or terminal update persists the last batch, including on failure.
				return result, err
			}
			job.Log(message)
			pending = true
		case <-ticker.C:
			if pending {
				if saveErr := s.repo.SubAppBuild.SaveBuild(ctx, job); saveErr != nil {
					slog.Warn("save build progress", "id", job.ID, "error", saveErr)
				}
				pending = false
			}
		}
	}
}

// assemble pins the input, admits its artifact and optionally promotes it through the existing rollout controller.
func (s *Service) assemble(ctx context.Context, user int64, app repository.SubApp, job *repository.SubAppBuild, plan buildPlan) error {
	input, base, upgrade := plan.input, plan.base, plan.upgrade
	if input.Revision == "" {
		switch input.Source.Kind {
		case domain.SourceGit:
			job.Log("正在查询分支的最新提交")
		case domain.SourceImage:
			job.Log("正在查询镜像摘要")
		case domain.SourceLocal:
			job.Log("正在读取本地源码并计算快照摘要")
		}
		if err := s.repo.SubAppBuild.SaveBuild(ctx, job); err != nil {
			return err
		}
		result, err := s.nodeRequest(ctx, domain.NodeCheck, input, nil)
		if err != nil {
			return err
		}
		input.Revision = result.Revision
	}
	job.Log("已锁定来源版本 " + strings.TrimPrefix(input.Revision, "sha256:")[:12])
	job.Phase, job.Revision = domain.BuildRunning, input.Revision
	if err := s.repo.SubAppBuild.SaveBuild(ctx, job); err != nil {
		return err
	}
	var result domain.NodeResult
	var err error
	if input.Source.Kind == domain.SourceBuild && plan.manifest.Components.API == nil {
		// Static snapshots are already deployable ZIPs and never need a container builder.
		result.Bundle = input.Archive
	} else {
		result, err = s.buildOnNode(ctx, input, job)
		if err != nil {
			return err
		}
	}
	if input.Source.Kind == domain.SourceImage {
		result.Bundle, err = imagePackage(app, base, input)
		if err != nil {
			return err
		}
	}
	job.Phase = domain.BuildRegistering
	if err = s.repo.SubAppBuild.SaveBuild(ctx, job); err != nil {
		return err
	}
	provenance, err := json.Marshal(input)
	if err != nil {
		return err
	}
	release, err := s.register(ctx, user, app, result.Bundle, registration{source: input.Source.Kind, provenance: provenance, version: plan.releaseVersion})
	if err != nil {
		return err
	}
	job.ReleaseID = &release.ID
	job.Log("制品校验通过，版本 " + release.Version + " 已就绪")
	if upgrade.Reviewed != nil && !matchesPreview(plan.manifest, release.Manifest) {
		return fmt.Errorf("%w：制品声明与配置预览不一致，已停止部署", domain.ErrConflict)
	}
	switch {
	case release.Live && (upgrade.Reviewed == nil || plan.sameConfig):
		job.Phase, job.Message = domain.BuildUnchanged, release.Version+" 与当前版本相同，未重复部署"
		return nil
	case !job.Publish:
		job.Phase, job.Message = domain.BuildReady, release.Version+" 已就绪，当前部署保持不变"
		return nil
	case upgrade.Reviewed == nil && (base.ID == 0 || app.Stopped):
		job.Phase, job.Message = domain.BuildReview, "请确认首次发布或重新启用所需的配置"
		return nil
	}
	job.Phase = domain.BuildDeploying
	if err = s.repo.SubAppBuild.SaveBuild(ctx, job); err != nil {
		return err
	}
	upgrade.ReleaseID = release.ID
	// Progress is observational: a log write must not prevent a healthy deployment from completing.
	upgrade.Progress = func(message string) {
		job.Log(message)
		if saveErr := s.repo.SubAppBuild.SaveBuild(ctx, job); saveErr != nil {
			slog.Warn("save deployment progress", "id", job.ID, "error", saveErr)
		}
	}
	deployment, err := s.Publish(ctx, user, app.ID, req.PublishRequest{Upgrade: &upgrade})
	if upgrade.Reviewed == nil && errors.Is(err, domain.ErrConfigIncomplete) {
		job.Phase, job.Message = domain.BuildReview, "运行声明或授权已变化，请确认配置和权限"
		return nil
	}
	if err != nil {
		return err
	}
	if deployment.Status != domain.DeploymentLive {
		return fmt.Errorf("%w：%s", domain.ErrInvalid, deployment.Error)
	}
	job.Phase, job.Message = domain.BuildLive, release.Version+" 已通过健康检查并上线"
	return nil
}

// imageManifest keeps the live runtime contract for image-only upgrades and configures a new HTTP service on first deploy.
func imageManifest(app repository.SubApp, base repository.SubAppRelease, input domain.NodeBuild) (domain.Manifest, error) {
	m := domain.Manifest{SchemaVersion: domain.SchemaVersion, Name: app.Name, Navigation: &domain.Navigation{Path: "/"}, Components: &domain.Components{}, DeploymentEgress: true}
	if base.ID != 0 {
		previous, err := domain.ParseManifest(base.Manifest)
		if err != nil {
			return m, err
		}
		if previous.Components.Web != nil {
			return m, fmt.Errorf("%w：组合应用需要提供完整制品", domain.ErrInvalid)
		}
		m = previous
	}
	ref, _ := name.ParseReference(input.Source.Image, name.StrictValidation)
	m.Components.API = &domain.APIComponent{Type: domain.ComponentContainer, Image: ref.Context().Name() + "@" + input.Revision, Port: input.Source.Port, HealthCheckPath: input.Source.Health}
	raw, err := json.Marshal(m)
	if err != nil {
		return m, err
	}
	return domain.ParseManifest(raw)
}

// imagePackage wraps the same pinned service declaration shown in the editor.
func imagePackage(app repository.SubApp, base repository.SubAppRelease, input domain.NodeBuild) ([]byte, error) {
	m, err := imageManifest(app, base, input)
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	file, err := writer.Create("manifest.json")
	if err != nil {
		return nil, err
	}
	if err = json.NewEncoder(file).Encode(m); err != nil {
		return nil, err
	}
	if err = writer.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// upgradeConfig saves the review or carries a compatible static or container contract forward under the cutover lock.
func (s *Service) upgradeConfig(ctx context.Context, tx *repository.Store, app repository.SubApp, user int64, upgrade req.UpgradeRequest) (repository.SubAppConfig, error) {
	var empty repository.SubAppConfig
	if app.Version != upgrade.Version || (app.CurrentDeploymentID == nil) != (upgrade.DeploymentID == 0) || app.CurrentDeploymentID != nil && *app.CurrentDeploymentID != upgrade.DeploymentID {
		return empty, domain.ErrConflict
	}
	if review := upgrade.Reviewed; review != nil {
		return s.saveConfig(ctx, tx, user, app.ID, req.SaveConfigRequest{ReleaseID: upgrade.ReleaseID, BaseID: review.BaseID, Config: review.Config})
	}
	if app.Stopped || app.CurrentDeploymentID == nil {
		return empty, domain.ErrConflict
	}
	live, err := tx.SubApp.Live(ctx, app.ID)
	if err != nil {
		return empty, err
	}
	if len(live) != 1 || live[0].Config.ID != upgrade.ConfigID {
		return empty, domain.ErrConflict
	}
	next, err := tx.SubApp.Release(ctx, app.ID, upgrade.ReleaseID)
	if err != nil {
		return empty, err
	}
	old, err := domain.ParseManifest(live[0].Release.Manifest)
	if err != nil {
		return empty, err
	}
	fresh, err := domain.ParseManifest(next.Manifest)
	if err != nil {
		return empty, err
	}
	if old.Components.API != nil && fresh.Components.API != nil {
		old.Components.API.Image = fresh.Components.API.Image
	}
	if !reflect.DeepEqual(old, fresh) {
		return empty, domain.ErrConfigIncomplete
	}
	current := live[0].Config
	view, err := configView(current, current.ID)
	if err != nil {
		return empty, err
	}
	if s.opts.AllowCalls {
		grants := s.availableUses(app.ID, fresh.Uses)
		for _, grant := range view.Uses {
			if !slices.Contains(grants, grant) {
				return empty, domain.ErrConfigIncomplete
			}
		}
	}
	draft := configDraft{scopes: view.Scopes, resources: view.Resources, uses: view.Uses, egress: view.Egress}
	if err = json.Unmarshal(current.Env, &draft.env); err != nil {
		return empty, err
	}
	if draft.secrets, err = s.openSecrets(current); err != nil {
		return empty, err
	}
	number, err := tx.SubApp.NextNumber(ctx, current.TableName(), app.ID)
	if err != nil {
		return empty, err
	}
	saved, err := s.sealConfig(draft, idgen.Next(), app.ID, next.ID, number, user)
	if err != nil {
		return empty, err
	}
	return saved, tx.SubApp.CreateConfig(ctx, &saved)
}
