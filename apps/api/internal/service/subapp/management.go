package subapp

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

type managementQuery struct {
	AppID          string           `json:"appId" help:"Exact app.<slug> key of an application referenced or published in this conversation."`
	Version        int              `json:"version" help:"Current integer version from inspect_app overview, not the release version."`
	Operation      string           `json:"operation" options:"start,stop,restart,build,build_and_publish,configure,deploy,redeploy,rollback,permissions" help:"build creates an artifact only. build_and_publish uses the live contract for a configured source. configure saves a snapshot without deploying. deploy uses a saved snapshot. redeploy uses the effective live snapshot. permissions replaces live scopes immediately."`
	Revision       string           `json:"revision,omitempty" help:"Required for source builds, including bound workspace projects. Copy the exact revision from inspect_app source. Use publish_app for first publication."`
	ReleaseVersion string           `json:"releaseVersion,omitempty" help:"Build only. Optional new version like v1.2.3. Defaults to nextReleaseVersion."`
	ReleaseID      string           `json:"releaseId,omitempty" help:"configure only. Exact release ID from releases."`
	ConfigID       string           `json:"configId,omitempty" help:"deploy: saved config ID. configure: latest base config ID, omit only for first config. permissions: live config ID."`
	DeploymentID   string           `json:"deploymentId,omitempty" help:"rollback only. ID of a superseded deployment, not its number."`
	Scopes         []string         `json:"scopes,omitempty" help:"Full granted scope list. Required for permissions. Optional on configure. Empty list revokes all."`
	Egress         []string         `json:"egress,omitempty" help:"configure only. Replace the complete outbound TCP grant list with host:port targets, PostgreSQL first when using DATABASE_URL. Omit to keep existing grants. Never include credentials."`
	Env            []publicVariable `json:"env,omitempty" help:"configure only. Change non-secret variables by key. Empty value clears it. Never supply credentials. Existing secrets are retained by the server."`
	Memory         int              `json:"memoryMiB,omitempty" help:"configure only, 64-4096 MiB."`
	CPU            int              `json:"cpuMilli,omitempty" help:"configure only, 100-4000 milliCPU."`
	Idle           *int             `json:"idleMinutes,omitempty" min:"0" help:"configure only, 0-1440 minutes. Zero disables idle sleep."`
}

type publicVariable struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// ManagementAction exposes only operations on installations selected by structured chat references.
func (s *Service) ManagementAction(installations map[string]int64) appaction.Action {
	schema, decode := appaction.Arguments[managementQuery]()
	return appaction.Action{
		AppMode: appaction.AppManagementMode, ToolName: appaction.AppManagementTool, Title: "管理应用",
		Description: "Manage apps referenced or published in this conversation on explicit user request. Inspect overview first. Check source and pin the revision before a source build. A queued build is not a deployment. Follow up with inspect_app builds, deployments and health. Do not retry an uncertain mutation or bypass a refusal.",
		Schema:      schema, Effect: appaction.Destructive,
		Prepare: func(ctx context.Context, raw string) (appaction.Call, error) {
			q, fields, err := decode(raw)
			id, ok := installations[q.AppID]
			if err != nil || !ok {
				return appaction.Call{}, appaction.ErrArguments
			}
			// Reject irrelevant parameters rather than silently approving a different operation.
			for name := range fields {
				switch name {
				case "appId", "version", "operation":
					continue
				case "releaseVersion", "revision":
					if q.Operation != domain.ManageBuild && q.Operation != domain.ManagePublish {
						return appaction.Call{}, appaction.ErrArguments
					}
				case "configId":
					if q.Operation != domain.ManageDeploy && q.Operation != domain.ManageConfigure && q.Operation != domain.ManagePermissions {
						return appaction.Call{}, appaction.ErrArguments
					}
				case "deploymentId":
					if q.Operation != domain.ManageRollback {
						return appaction.Call{}, appaction.ErrArguments
					}
				case "scopes":
					if q.Operation != domain.ManageConfigure && q.Operation != domain.ManagePermissions {
						return appaction.Call{}, appaction.ErrArguments
					}
				default:
					if q.Operation != domain.ManageConfigure {
						return appaction.Call{}, appaction.ErrArguments
					}
				}
			}
			return s.prepareManagement(ctx, id, q)
		},
	}
}

// prepareManagement resolves human-readable approval targets and captures the same immutable IDs for execution.
func (s *Service) prepareManagement(ctx context.Context, id int64, q managementQuery) (appaction.Call, error) {
	var zero appaction.Call
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return zero, err
	}
	if app.Version != q.Version {
		return zero, domain.ErrConflict
	}
	var live repository.SubAppDeployment
	if app.CurrentDeploymentID != nil {
		live, err = s.repo.SubApp.Deployment(ctx, id, *app.CurrentDeploymentID)
		if err != nil {
			return zero, err
		}
	}
	preview := map[string]any{"application": app.Name + " (" + app.Slug + ")"}
	if live.ID != 0 {
		preview["deployment"] = live.Number
	}
	result := map[string]any{"appId": q.AppID, "operation": q.Operation}
	var execute func(context.Context, int64) error
	switch q.Operation {
	case domain.ManageStart, domain.ManageStop, domain.ManageRestart:
		if live.ID == 0 {
			return zero, domain.ErrNotDeployed
		}
		if (q.Operation == domain.ManageStart) != app.Stopped {
			return zero, domain.ErrConflict
		}
		preview["operation"] = map[string]string{domain.ManageStart: "启用应用", domain.ManageStop: "停用应用", domain.ManageRestart: "重启应用，服务将短暂中断"}[q.Operation]
		execute = func(ctx context.Context, _ int64) error {
			if err := s.changeAdmission(ctx, id, q.Operation, q.Version); err != nil {
				return err
			}
			result["stopped"] = q.Operation == domain.ManageStop
			return nil
		}
	case domain.ManageBuild, domain.ManagePublish:
		publish := q.Operation == domain.ManagePublish
		if q.ReleaseVersion == "" {
			q.ReleaseVersion, err = s.repo.SubApp.NextReleaseVersion(ctx, id)
			if err != nil {
				return zero, err
			}
			if q.ReleaseVersion == "" {
				return zero, domain.ErrInvalid
			}
		}
		if err := s.checkBuildVersion(ctx, id, q.ReleaseVersion); err != nil {
			return zero, err
		}
		preview["version"] = q.ReleaseVersion
		preview["operation"] = "构建版本，不上线"
		input, err := s.checkedSource(app, q.Version)
		if err != nil {
			return zero, err
		}
		input.Revision = q.Revision
		if q.Revision == "" || !input.ValidRevision() {
			return zero, appaction.ErrArguments
		}
		preview["revision"] = q.Revision
		if publish {
			if live.ID == 0 || app.Stopped {
				return zero, domain.ErrNotDeployed
			}
			preview["operation"] = "构建并上线，沿用当前线上配置和权限"
		}
		execute = func(ctx context.Context, user int64) error {
			job, err := s.StartBuild(ctx, user, id, req.ContainerBuildRequest{Version: q.Version, Revision: q.Revision, ReleaseVersion: q.ReleaseVersion, Publish: publish, ExpectedConfigID: live.EffectiveConfigID()})
			if err != nil {
				return err
			}
			result["buildId"], result["phase"], result["publishRequested"] = fmt.Sprint(job.ID), job.Phase, job.Publish
			return nil
		}
	case domain.ManageDeploy, domain.ManageRedeploy, domain.ManageRollback:
		input, err := s.managementDeployment(ctx, id, q, live, preview)
		if err != nil {
			return zero, err
		}
		execute = func(ctx context.Context, user int64) error {
			d, err := s.Publish(ctx, user, id, input)
			if err != nil {
				return err
			}
			result["deploymentId"], result["number"], result["status"], result["releaseVersion"] = fmt.Sprint(d.ID), d.Number, d.Status, d.ReleaseVersion
			return nil
		}
	case domain.ManagePermissions:
		if q.Scopes == nil || len(q.Scopes) > 100 || live.ID == 0 || q.ConfigID != fmt.Sprint(live.EffectiveConfigID()) || app.Stopped {
			return zero, appaction.ErrArguments
		}
		release, err := s.repo.SubApp.Release(ctx, id, live.ReleaseID)
		if err != nil {
			return zero, err
		}
		m, err := domain.ParseManifest(release.Manifest)
		if err != nil {
			return zero, err
		}
		if err = m.ValidateGrants(q.Scopes); err != nil {
			return zero, err
		}
		preview["operation"], preview["scopes"] = "替换线上权限，立即生效", q.Scopes
		execute = func(ctx context.Context, user int64) error {
			c, err := s.ApplyPermissions(ctx, user, id, req.PermissionRequest{DeploymentID: live.ID, BaseID: live.EffectiveConfigID(), Scopes: q.Scopes})
			if err != nil {
				return err
			}
			result["configId"], result["number"] = fmt.Sprint(c.ID), c.Number
			return nil
		}
	case domain.ManageConfigure:
		input, err := s.managementConfig(ctx, id, q, preview)
		if err != nil {
			return zero, err
		}
		execute = func(ctx context.Context, user int64) error {
			c, err := s.SaveConfig(ctx, user, id, input)
			if err != nil {
				return err
			}
			result["configId"], result["number"], result["deployed"] = fmt.Sprint(c.ID), c.Number, false
			return nil
		}
	default:
		return zero, appaction.ErrArguments
	}
	return appaction.Call{Preview: preview, Execute: func(ctx context.Context, actor appaction.Actor) (appaction.Result, error) {
		if err := execute(ctx, actor.UserID); err != nil {
			return appaction.Result{}, err
		}
		result["observedAt"] = time.Now().UTC()
		return appaction.Result{Data: result, Receipt: result}, nil
	}}, nil
}

// managementDeployment binds the selected snapshot or historical deployment to the reviewed live version.
func (s *Service) managementDeployment(ctx context.Context, id int64, q managementQuery, live repository.SubAppDeployment, preview map[string]any) (req.PublishRequest, error) {
	input := req.PublishRequest{ExpectedVersion: q.Version, ExpectedConfigID: live.EffectiveConfigID()}
	configID := live.EffectiveConfigID()
	switch q.Operation {
	case domain.ManageDeploy:
		var err error
		configID, err = strconv.ParseInt(q.ConfigID, 10, 64)
		if err != nil || configID <= 0 {
			return req.PublishRequest{}, appaction.ErrArguments
		}
		preview["operation"] = "部署指定配置并上线"
	case domain.ManageRedeploy:
		if live.ID == 0 {
			return req.PublishRequest{}, domain.ErrNotDeployed
		}
		preview["operation"] = "按当前生效配置重新部署并上线"
	case domain.ManageRollback:
		target, err := strconv.ParseInt(q.DeploymentID, 10, 64)
		if err != nil || target <= 0 {
			return req.PublishRequest{}, appaction.ErrArguments
		}
		old, err := s.repo.SubApp.Deployment(ctx, id, target)
		if err != nil {
			return req.PublishRequest{}, err
		}
		if old.Status != domain.DeploymentSuperseded {
			return req.PublishRequest{}, domain.ErrConflict
		}
		input.RollbackOf, configID = old.ID, old.EffectiveConfigID()
		preview["operation"] = fmt.Sprintf("回滚并上线部署 #%d 的版本和配置", old.Number)
	}
	config, err := s.repo.SubApp.Config(ctx, configID)
	if err != nil {
		return req.PublishRequest{}, err
	}
	if config.AppID != id {
		return req.PublishRequest{}, domain.ErrNotFound
	}
	release, err := s.repo.SubApp.Release(ctx, id, config.ReleaseID)
	if err != nil {
		return req.PublishRequest{}, err
	}
	view, err := configView(config, live.EffectiveConfigID())
	if err != nil {
		return req.PublishRequest{}, err
	}
	preview["version"], preview["configNumber"], preview["scopes"] = release.Version, config.Number, append([]string{}, view.Scopes...)
	if len(view.Egress) > 0 {
		preview["egress"] = view.Egress
	}
	if input.RollbackOf == 0 {
		input.ConfigID = configID
	}

	return input, nil
}

// managementConfig patches the latest snapshot without sending stored values through the model or approval log.
func (s *Service) managementConfig(ctx context.Context, id int64, q managementQuery, preview map[string]any) (req.SaveConfigRequest, error) {
	var in req.SaveConfigRequest
	releaseID, err := strconv.ParseInt(q.ReleaseID, 10, 64)
	if err != nil || releaseID <= 0 || len(q.Env) > domain.MaxEnvVariables || len(q.Scopes) > 100 ||
		q.Memory != 0 && (q.Memory < 64 || q.Memory > 4096) || q.CPU != 0 && (q.CPU < 100 || q.CPU > 4000) || q.Idle != nil && *q.Idle > 1440 {
		return in, appaction.ErrArguments
	}
	draft, err := s.DeployDraft(ctx, id, releaseID)
	if err != nil {
		return in, err
	}
	in.ReleaseID, in.ExpectedVersion = releaseID, q.Version
	m := draft.Release.Manifest
	preview["operation"], preview["version"] = "保存配置快照，暂不上线", draft.Release.Version
	changes := map[string]bool{}
	keys := []string{}
	for _, v := range q.Env {
		if changes[v.Key] || len(v.Value) > 8192 || !domain.ValidEnvKey(v.Key) || logging.SensitiveKey(v.Key) {
			return in, appaction.ErrArguments
		}
		changes[v.Key] = true
		keys = append(keys, v.Key)
	}
	c := &in.Config
	if base := draft.Base; base != nil {
		if q.ConfigID != fmt.Sprint(base.ID) {
			return in, domain.ErrConflict
		}
		in.BaseID = base.ID
		preview["configNumber"] = base.Number
		c.Scopes, c.Egress = base.Scopes, base.Egress
		if m.Components.API != nil && base.Resources.MemoryMiB > 0 {
			c.Resources = req.ResourcesRequest{MemoryMiB: base.Resources.MemoryMiB, CPUMilli: base.Resources.CPUMilli, IdleMinutes: &base.Resources.IdleMinutes}
		}
		for _, v := range base.Env {
			changed := changes[v.Key]
			if changed && v.Secret {
				return in, appaction.ErrArguments
			}
			if changed {
				continue
			}
			value := req.EnvValueRequest{Key: v.Key, Keep: v.Secret, Value: v.Value}
			if v.Secret && !slices.ContainsFunc(m.Env, func(e domain.EnvDeclaration) bool { return e.Key == v.Key }) {
				value.Secret = &v.Secret
			}
			c.Env = append(c.Env, value)
		}
	} else if q.ConfigID != "" {
		return in, domain.ErrConflict
	}
	for _, v := range q.Env {
		if v.Key == domain.DatabaseURL || slices.ContainsFunc(m.Env, func(e domain.EnvDeclaration) bool { return e.Key == v.Key && e.Secret }) {
			return in, appaction.ErrArguments
		}
		c.Env = append(c.Env, req.EnvValueRequest{Key: v.Key, Value: v.Value})
	}
	if len(keys) > 0 {
		preview["envKeys"] = strings.Join(keys, ", ")
	}
	if q.Egress != nil {
		c.Egress = q.Egress
	}
	if q.Scopes != nil {
		c.Scopes = q.Scopes
	}
	if q.Memory != 0 {
		c.Resources.MemoryMiB = q.Memory
	}
	if q.CPU != 0 {
		c.Resources.CPUMilli = q.CPU
	}
	if q.Idle != nil {
		c.Resources.IdleMinutes = q.Idle
	}
	// Reject incomplete drafts before approval. SaveConfig checks the same base under its write lock.
	validated, _, err := s.validateConfig(ctx, s.repo, id, m, in.BaseID, *c)
	if err != nil {
		return in, err
	}
	preview["scopes"] = append([]string{}, validated.scopes...)
	if q.Egress != nil || len(validated.egress) > 0 {
		preview["egress"] = append([]string{}, validated.egress...)
	}
	if m.Components.API != nil {
		sleep := "不休眠"
		if validated.resources.IdleMinutes > 0 {
			sleep = fmt.Sprintf("空闲 %d 分钟后休眠", validated.resources.IdleMinutes)
		}
		preview["resources"] = fmt.Sprintf("%d MiB · %d 毫核 · %s", validated.resources.MemoryMiB, validated.resources.CPUMilli, sleep)
	}
	return in, nil
}
