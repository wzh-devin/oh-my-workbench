package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/netip"
	"path/filepath"
	"reflect"
	"slices"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Publisher accepts a complete graph and returns only after routing has been proved.
type Publisher interface {
	Apply(context.Context, []appgateway.Deployment, []appgateway.Deployment) (string, error)
	Drain(context.Context, appgateway.Deployment) error
	Probe(context.Context, appgateway.Deployment) error
	Idle(appgateway.Deployment) bool
	InvokeAction(context.Context, appgateway.Deployment, domain.ActionDecl, appaction.Actor, json.RawMessage) (appaction.Result, error)
}

// AttachGateway installs the single controller before the first reconciliation.
func (s *Service) AttachGateway(ctx context.Context, p Publisher, identityJWKS []byte) {
	s.publication.Lock()
	defer s.publication.Unlock()
	s.routes = p
	s.identityJWKS = identityJWKS
	s.directory.mu.Lock()
	s.directory.parent = ctx
	s.directory.apps = make(map[int64]*publishedApp)
	s.directory.mu.Unlock()
	s.active = make(map[int64]appgateway.Deployment)
}

// replace publishes one change while preserving the other installations. The caller owns publication.
func (s *Service) replace(ctx context.Context, id int64, d *appgateway.Deployment) (string, error) {
	next := maps.Clone(s.active)
	if d == nil {
		delete(next, id)
	} else {
		next[id] = *d
	}
	version, err := s.routes.Apply(ctx, slices.Collect(maps.Values(next)), slices.Collect(maps.Values(s.active)))
	if err == nil {
		s.active = next
	}
	return version, err
}

// binding identifies a launch without exposing its runtime secrets.
func binding(live repository.SubAppLive) protocol.Binding {
	d := live.Deployment
	return protocol.Binding{AppID: d.AppID, DeploymentID: d.ID, ConfigID: d.ConfigID, ReleaseID: d.ReleaseID, Digest: live.Release.Digest}
}

// VerifyInstance rejects stale endpoint reuse even within the same deployment.
func (s *Service) VerifyInstance(ctx context.Context, appID, depID int64, container, endpoint string) (protocol.Instance, error) {
	var zero protocol.Instance
	ok, err := s.repo.SubApp.OwnsLiveInstance(ctx, appID, depID, container, true)
	if err != nil {
		return zero, err
	}
	if !ok {
		return zero, domain.ErrDraining
	}
	live, err := s.repo.SubApp.Live(ctx, appID)
	if err != nil {
		return zero, err
	}
	if len(live) != 1 || live[0].Deployment.ID != depID {
		return zero, domain.ErrDraining
	}
	i, err := s.deployments.Do(ctx, protocol.Command[protocol.AppSpec]{Operation: protocol.Inspect, Ref: protocol.Ref{Binding: binding(live[0]), Container: container}})
	if err != nil {
		return zero, err
	}
	if !i.Ready || i.Container != container || i.Endpoint != endpoint {
		return zero, domain.ErrDraining
	}
	return i, nil
}

// prepare verifies the original release and provisions only its declared components.
func (s *Service) prepare(ctx context.Context, live repository.SubAppLive, previous *repository.SubAppLive, report func(string)) (appgateway.Deployment, error) {
	r := live.Release
	d := appgateway.Deployment{Host: live.App.Slug + "." + s.Domain(), AppID: live.App.ID, DeploymentID: live.Deployment.ID, Serving: true}
	m, err := domain.ParseManifest(r.Manifest)
	if err != nil {
		return d, err
	}
	canonical, err := json.Marshal(m)
	if err != nil {
		return d, err
	}
	if domain.ComponentDigest(canonical, r.WebDigest, r.ImagePin) != r.Digest {
		return d, domain.ErrManifestInvalid
	}
	if web := m.Components.Web; web != nil {
		d.Web = true
		if err := appruntime.VerifyWeb(ctx, filepath.Join(s.ReleaseDir(d.AppID, r.Digest), web.Root), *m.Components, r.WebDigest); err != nil {
			return d, err
		}
	}
	api := m.Components.API
	if api == nil {
		if previous != nil {
			return d, s.detach(ctx, *previous)
		}
		return d, nil
	}
	cmd := protocol.AppSpec{IdentityJWKS: s.identityJWKS, Manifest: canonical, WebDigest: r.WebDigest, Pin: r.ImagePin, Env: map[string]string{}}
	if s.opts.AllowCalls {
		var uses []domain.UseGrant
		if err := json.Unmarshal(live.Config.Uses, &uses); err != nil {
			return d, err
		}
		cmd.AllowCalls = len(uses) > 0
	}
	var env []envItem
	if err := json.Unmarshal(live.Config.Env, &env); err != nil {
		return d, err
	}
	if err := json.Unmarshal(live.Config.Resources, &cmd.Resources); err != nil {
		return d, err
	}
	if err := json.Unmarshal(live.Config.Egress, &cmd.Egress); err != nil {
		return d, err
	}
	secrets, err := s.openSecrets(live.Config)
	if err != nil {
		return d, err
	}
	for _, item := range env {
		if item.Stage != domain.StageRuntime {
			continue
		}
		if item.Secret {
			var found bool
			item.Value, found = secrets[item.Key]
			if !found {
				return d, domain.ErrConfigIncomplete
			}
		}
		cmd.Env[item.Key] = item.Value
	}
	request := protocol.Command[protocol.AppSpec]{Operation: protocol.Create, Ref: protocol.Ref{Binding: binding(live)}, Spec: &cmd}
	if previous != nil {
		old, err := s.deployments.Do(ctx, protocol.Command[protocol.AppSpec]{Operation: protocol.Inspect, Ref: protocol.Ref{Binding: binding(*previous)}})
		if err != nil {
			return d, err
		}
		if old.Launch != "" {
			request.Operation = protocol.Update
			request.Previous = &old.Ref
		}
	}
	if report != nil {
		report("正在准备候选容器和运行配置")
	}
	i, err := s.deployments.Do(ctx, request)
	if err != nil {
		return d, err
	}
	if d.Endpoint, err = netip.ParseAddrPort(i.Endpoint); err != nil {
		return d, err
	}
	if i.Launch == "" || i.Container == "" || i.Access == nil {
		return d, domain.ErrComponentsPending
	}
	d.InstanceID = i.Container
	d.Access = i.Access
	// A recovered instance may still carry its former grant. Never republish its private call route.
	d.Access.Actions = d.Access.Actions && s.opts.AllowCalls
	// A manifest or a matching slug alone must not let a third-party image authorize LAN access.
	systemRelease := r.Source == domain.SourceCatalog && live.App.CatalogReleaseID != nil && *live.App.CatalogReleaseID == r.ID
	localBuild := r.Source == domain.SourceLocal && s.buildEnabled(live.App)
	d.CheckPrivate = (live.App.SystemBundleID != nil || live.App.SystemSource) && s.installedSystem(live.App) != nil && (systemRelease || localBuild)
	d.HealthPath = api.HealthCheckPath
	d.IdleTimeout = time.Duration(cmd.Resources.IdleMinutes) * time.Minute
	// A candidate is stopped while the old writer drains. Its database listener must be acknowledged before startup.
	if previous != nil {
		if err := s.detach(ctx, *previous); err != nil {
			return d, err
		}
	}
	if !i.Running && (len(d.Access.Targets) > 0 || d.Access.Actions || d.Access.ProxyPort != 0) {
		staged := d
		staged.Serving = false
		if _, err := s.replace(ctx, d.AppID, &staged); err != nil {
			return d, err
		}
	}
	if report != nil {
		report("正在启动候选容器")
	}
	started, err := s.deployments.Do(ctx, protocol.Command[protocol.AppSpec]{Operation: protocol.Start, Ref: i.Ref})
	if err != nil {
		return d, err
	}
	if !started.Ready || started.Endpoint != i.Endpoint {
		return d, domain.ErrComponentsPending
	}
	return d, s.repo.SubApp.BindInstance(ctx, live, i.Container)
}

// retire removes an application instance only after its routes have been withdrawn.
func (s *Service) retire(ctx context.Context, live repository.SubAppLive) error {
	if live.Release.ImageDigest == "" {
		return nil
	}
	i, err := s.deployments.Do(ctx, protocol.Command[protocol.AppSpec]{Operation: protocol.Inspect, Ref: protocol.Ref{Binding: binding(live)}})
	if err != nil {
		return err
	}
	if i.Launch != "" {
		for _, op := range []protocol.Operation{protocol.Stop, protocol.Remove} {
			if _, err := s.deployments.Do(ctx, protocol.Command[protocol.AppSpec]{Operation: op, Ref: i.Ref}); err != nil {
				return err
			}
		}
	}
	return s.repo.SubApp.BindInstance(ctx, live, "")
}

// detach keeps private egress alive until the last request has drained, including long-lived streams.
func (s *Service) detach(ctx context.Context, live repository.SubAppLive) error {
	id := live.App.ID
	if d, ok := s.active[id]; ok && d.DeploymentID == live.Deployment.ID {
		if d.Endpoint.IsValid() && d.Serving {
			d.Serving = false
			d.Wake = false
			if _, err := s.replace(ctx, id, &d); err != nil {
				return err
			}
		}
		// A previous drain can time out after the public route has already been withdrawn.
		if d.Endpoint.IsValid() {
			if err := s.routes.Drain(ctx, d); err != nil {
				return err
			}
		}
		if _, err := s.replace(ctx, id, nil); err != nil {
			return err
		}
	}
	return s.retire(ctx, live)
}

// checkRollback prevents an older release from silently restoring revoked grants.
// Explicit redeployment after reviewing that release's configuration is still allowed.
func checkRollback(current, target repository.SubAppLive) error {
	live, err := configView(current.Config, current.Config.ID)
	if err != nil {
		return err
	}
	old, err := configView(target.Config, current.Config.ID)
	if err != nil {
		return err
	}
	denied := fmt.Errorf("%w：回滚会扩大应用权限，请检查目标版本的配置后重新发布", domain.ErrConflict)
	// A rollback may not restore an outbound destination removed from the live configuration.
	for _, host := range old.Egress {
		if !slices.Contains(live.Egress, host) {
			return denied
		}
	}
	for _, scope := range old.Scopes {
		if !slices.Contains(live.Scopes, scope) {
			return denied
		}
	}
	for _, grant := range old.Uses {
		if !slices.Contains(live.Uses, grant) {
			return denied
		}
	}
	// The same scope name may cover different operations in two releases.
	if len(old.Scopes) > 0 && current.Release.ID != target.Release.ID {
		active, err := domain.ParseManifest(current.Release.Manifest)
		if err != nil {
			return err
		}
		previous, err := domain.ParseManifest(target.Release.Manifest)
		if err != nil {
			return err
		}
		for _, op := range previous.Actions {
			if op.Granted(old.Scopes) && !slices.ContainsFunc(active.Actions, func(now domain.ActionDecl) bool {
				return now.Mode == op.Mode && now.Granted(live.Scopes) && reflect.DeepEqual(now.Contract(), op.Contract())
			}) {
				return denied
			}
		}
	}
	return nil
}

// candidate reserves the only writer transition and pins both immutable inputs before any I/O.
func (s *Service) candidate(ctx context.Context, user, id int64, in req.PublishRequest) (repository.SubAppLive, error) {
	var live repository.SubAppLive
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		// An approval must not replace a different deployment or a newly edited live grant.
		if in.ExpectedVersion != 0 {
			if app.Version != in.ExpectedVersion {
				return domain.ErrConflict
			}
			if app.CurrentDeploymentID != nil {
				current, err := tx.SubApp.Deployment(ctx, id, *app.CurrentDeploymentID)
				if err != nil {
					return err
				}
				if current.EffectiveConfigID() != in.ExpectedConfigID {
					return domain.ErrConflict
				}
			}
		}
		live.App = app
		d := &live.Deployment
		*d = repository.SubAppDeployment{ID: idgen.Next(), AppID: id, PreviousDeploymentID: app.CurrentDeploymentID, Status: domain.DeploymentRunning, Trigger: domain.TriggerDeploy, Phase: domain.StepPrepare, Steps: json.RawMessage("[]"), CreatedAt: time.Now(), DeployedBy: user, BlocksWrites: true, CredentialGeneration: 1}
		if in.RollbackOf != 0 {
			old, err := tx.SubApp.Deployment(ctx, id, in.RollbackOf)
			if err != nil {
				return err
			}
			if old.Status != domain.DeploymentSuperseded {
				return domain.ErrConflict
			}
			d.Trigger, d.RollbackOf = domain.TriggerRollback, &old.ID
			in.ConfigID = old.EffectiveConfigID()
		}
		// Compare and copy the active config while holding the same lock that reserves cutover.
		if in.Upgrade != nil {
			if live.Config, err = s.upgradeConfig(ctx, tx, app, user, *in.Upgrade); err != nil {
				return err
			}
		} else if live.Config, err = tx.SubApp.Config(ctx, in.ConfigID); err != nil {
			return err
		}
		if live.Config.AppID != id {
			return domain.ErrNotFound
		}
		d.ConfigID, d.ReleaseID = live.Config.ID, live.Config.ReleaseID
		if live.Release, err = tx.SubApp.Release(ctx, id, d.ReleaseID); err != nil {
			return err
		}
		if in.RollbackOf != 0 {
			current, err := tx.SubApp.Live(ctx, id)
			if err != nil {
				return err
			}
			if len(current) != 1 {
				return domain.ErrConflict
			}
			if err = checkRollback(current[0], live); err != nil {
				return err
			}
		}
		if live.Release.ImageDigest != "" && s.opts.DeployerSocket == "" {
			return domain.ErrComponentsPending
		}
		if d.Number, err = tx.SubApp.NextNumber(ctx, "omw_sub_app_deployment", id); err != nil {
			return err
		}
		return tx.SubApp.CreateDeployment(ctx, d)
	})
	return live, err
}

// finish moves the live pointer, credential generation and history in one transaction.
func (s *Service) finish(ctx context.Context, d repository.SubAppDeployment, success bool) error {
	now := time.Now()
	d.FinishedAt = &now
	return s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := tx.SubApp.LockApp(ctx, d.AppID)
		if err != nil {
			return err
		}
		if (app.CurrentDeploymentID == nil) != (d.PreviousDeploymentID == nil) || app.CurrentDeploymentID != nil && *app.CurrentDeploymentID != *d.PreviousDeploymentID {
			return domain.ErrConflict
		}
		level, result := domain.LevelInfo, domain.StepDone
		if success {
			if err := tx.SubApp.SupersedeLive(ctx, app.ID, d.ID); err != nil {
				return err
			}
			app.CurrentDeploymentID, app.Stopped = &d.ID, false
			if err := tx.SubApp.UpdateApp(ctx, &app); err != nil {
				return err
			}
			d.Status = domain.DeploymentLive
		} else {
			level, result = domain.LevelError, domain.StepFailed
			d.Status, d.Recovery = domain.DeploymentFailed, "已恢复发布前状态"
			if d.Error == "" {
				d.Error = "发布未完成，已撤销候选版本"
			}
		}
		// Recovery re-reads this record after removing the candidate. Preserve the captured failure verbatim.
		var steps []resp.DeploymentStepResponse
		if err := json.Unmarshal(d.Steps, &steps); err != nil {
			return err
		}
		if len(steps) == 0 || steps[len(steps)-1].Status != domain.StepFailed {
			elapsed := now.Sub(d.CreatedAt).Milliseconds()
			for _, step := range steps {
				elapsed -= step.Duration
			}
			steps = append(steps, resp.DeploymentStepResponse{Name: d.Phase, Status: result, Duration: elapsed})
			if d.Steps, err = json.Marshal(steps); err != nil {
				return err
			}
		}
		if err := tx.SubApp.SaveDeployment(ctx, &d); err != nil {
			return err
		}
		return addEvent(ctx, tx, app.ID, domain.EventDeploy, level, fmt.Sprintf("部署 #%d · %s · %s", d.Number, d.Trigger, d.Status))
	})
}

// Publish serializes rollout and rollback through the same verified cutover.
func (s *Service) Publish(ctx context.Context, user, id int64, in req.PublishRequest) (resp.DeploymentResponse, error) {
	var zero resp.DeploymentResponse
	if !s.publication.TryLock() {
		return zero, domain.ErrDraining
	}
	defer s.publication.Unlock()
	if !s.ready {
		return zero, domain.ErrComponentsPending
	}
	next, err := s.candidate(ctx, user, id, in)
	if err != nil {
		// A database disconnect while reserving the deployment can leave a committed intent.
		if next.Deployment.Number != 0 {
			s.ready = false
		}
		return zero, err
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Minute)
	defer cancel()
	d := &next.Deployment
	s.withdrawActions(id)
	old, err := s.repo.SubApp.Live(ctx, id)
	// Static releases have no writer. Keep the old files routable until the candidate is proved.
	var previous *repository.SubAppLive
	if err == nil && len(old) > 0 && old[0].Release.ImageDigest != "" {
		previous = &old[0]
	}
	var route appgateway.Deployment
	var steps []resp.DeploymentStepResponse
	started := d.CreatedAt
	var report func(string)
	if in.Upgrade != nil {
		report = in.Upgrade.Progress
	}
	if err == nil {
		route, err = s.prepare(ctx, next, previous, report)
	}
	if err == nil {
		now := time.Now()
		steps = append(steps, resp.DeploymentStepResponse{Name: domain.StepPrepare, Status: domain.StepDone, Duration: now.Sub(started).Milliseconds()})
		started = now
		d.Phase = domain.StepSwitch
		if d.Steps, err = json.Marshal(steps); err == nil {
			err = s.repo.SubApp.SaveDeployment(ctx, d)
		}
	}
	if err == nil {
		if report != nil {
			report("正在验证路由和服务健康状态")
		}
		d.DesiredRouteVersion, err = s.replace(ctx, id, &route)
	}
	if err == nil {
		err = s.finish(ctx, *d, true)
	}
	if err == nil {
		err = s.publishActions(next)
	}
	s.changed(id)
	if err != nil {
		// Persist only controlled error text. Docker and database errors can contain credentials.
		failed := resp.DeploymentStepResponse{Name: d.Phase, Status: domain.StepFailed, Duration: time.Since(started).Milliseconds()}
		var probe *domain.ProbeError
		switch {
		case errors.Is(err, protocol.ErrTargetResolution):
			d.Error = protocol.ErrTargetResolution.Error()
		case errors.Is(err, protocol.ErrNetworkDenied):
			d.Error = protocol.ErrNetworkDenied.Error()
		case errors.Is(err, protocol.ErrImage):
			d.Error = "镜像不可用，请核对镜像名称、标签与节点架构"
		case errors.As(err, &probe):
			failed.Name = domain.StepHealth
			d.Error = probe.Error()
		case errors.Is(err, domain.ErrHealthCheck):
			failed.Name = domain.StepHealth
			d.Error = domain.ErrHealthCheck.Error()
		case d.Phase == domain.StepPrepare:
			d.Error = "准备或启动容器失败，请检查镜像、运行配置和网络连接"
		default:
			d.Error = "切换应用路由失败，请检查网关状态"
		}
		slog.Error("application publication failed", "deployment", d.ID, "error", d.Error)
		record, stop := context.WithTimeout(context.WithoutCancel(ctx), 7*time.Second)
		defer stop()
		s.captureFailure(record, next, route.InstanceID, &failed)
		encoded, saveErr := json.Marshal(append(steps, failed))
		if saveErr == nil {
			d.Steps = encoded
			saveErr = s.repo.SubApp.SaveDeployment(record, d)
		}
		if saveErr != nil && !errors.Is(saveErr, domain.ErrConflict) {
			slog.Error("cannot record failure stage", "deployment", d.ID, "error", saveErr)
		}
		// A lost commit response is ambiguous. Re-read the transaction outcome before touching either instance.
		s.ready = false
		if report != nil {
			report("发布遇到错误，正在核对部署状态并尝试恢复")
		}
		recovery, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Minute)
		defer cancel()
		if e := s.reconcile(recovery); e != nil {
			slog.Error("application rollback pending", "deployment", d.ID, "error", e)
			return zero, domain.ErrComponentsPending
		}
	}
	saved, err := s.repo.SubApp.Deployment(ctx, id, d.ID)
	if err != nil {
		return zero, err
	}
	return newNumberIndex(ctx, s.repo, id).view(saved)
}
