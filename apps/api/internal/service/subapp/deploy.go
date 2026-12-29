package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"

	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// SaveConfig serializes configuration revisions without changing the live deployment.
func (s *Service) SaveConfig(ctx context.Context, userID, appID int64, input subapp_req.SaveConfigRequest) (subapp_resp.ConfigResponse, error) {
	var saved repository.SubAppConfig
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, appID)
		if err != nil {
			return err
		}
		if input.ExpectedVersion != 0 && input.ExpectedVersion != app.Version {
			return subapp_domain.ErrConflict
		}
		saved, err = s.saveConfig(ctx, tx, userID, appID, input)
		return err
	})
	if err != nil {
		return subapp_resp.ConfigResponse{}, err
	}
	return configView(saved, 0)
}

// validateConfig checks the observed baseline, retained secrets and current grants before any build or save.
func (s *Service) validateConfig(ctx context.Context, tx *repository.Store, appID int64, manifest subapp_domain.Manifest, baseID int64, input subapp_req.ConfigRequest) (configDraft, repository.SubAppConfig, error) {
	latest, err := tx.SubApp.LatestConfig(ctx, appID)
	hasLatest := err == nil
	if err != nil && !errors.Is(err, subapp_domain.ErrNotFound) {
		return configDraft{}, latest, err
	}
	if latest.ID != baseID {
		return configDraft{}, latest, subapp_domain.ErrConflict
	}
	previous := map[string]string{}
	if hasLatest {
		if previous, err = s.openSecrets(latest); err != nil {
			return configDraft{}, latest, err
		}
	}
	draft, err := buildConfig(manifest, input, previous)
	if err != nil {
		return configDraft{}, latest, err
	}
	// Match the exact grant shown in the draft. A reinstall or policy change requires a fresh choice.
	draft.uses = []subapp_domain.UseGrant{}
	if len(input.Uses) > 0 {
		for _, available := range s.availableUses(appID, manifest.Uses) {
			if slices.Contains(input.Uses, available) {
				draft.uses = append(draft.uses, available)
			}
		}
		if len(input.Uses) != len(draft.uses) {
			return configDraft{}, latest, subapp_domain.ErrConflict
		}
	}
	return draft, latest, nil
}

// saveConfig binds a validated draft to a registered artifact under the caller's deployment lock.
func (s *Service) saveConfig(ctx context.Context, tx *repository.Store, userID, appID int64, input subapp_req.SaveConfigRequest) (repository.SubAppConfig, error) {
	var saved repository.SubAppConfig
	release, err := tx.SubApp.Release(ctx, appID, input.ReleaseID)
	if err != nil {
		return saved, err
	}
	manifest, err := subapp_domain.ParseManifest(release.Manifest)
	if err != nil {
		return saved, err
	}
	draft, latest, err := s.validateConfig(ctx, tx, appID, manifest, input.BaseID, input.Config)
	if err != nil {
		return saved, err
	}
	saved = latest
	same := false
	if latest.ReleaseID == release.ID {
		if same, err = s.sameConfig(draft, latest); err != nil {
			return saved, err
		}
	}
	if !same {
		number, err := tx.SubApp.NextNumber(ctx, "omw_sub_app_config", appID)
		if err != nil {
			return saved, err
		}
		config, err := s.sealConfig(draft, idgen.Next(), appID, release.ID, number, userID)
		if err != nil {
			return saved, err
		}
		if err := tx.SubApp.CreateConfig(ctx, &config); err != nil {
			return saved, err
		}
		if err := addEvent(ctx, tx, appID, subapp_domain.EventConfig, subapp_domain.LevelInfo, fmt.Sprintf("保存配置快照 #%d", number)); err != nil {
			return saved, err
		}
		saved = config
	}
	return saved, nil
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

// ResolveStatic maps a request path to a file of a static release, applying index.html and the SPA fallback.
// It returns "" when nothing should be served. Paths are cleaned first, so they cannot leave dir.
func ResolveStatic(dir string, manifest subapp_domain.Manifest, requestPath string) string {
	web := manifest.Components.Web
	if web == nil || manifest.Components.Route(requestPath) != subapp_domain.RouteWeb {
		return ""
	}
	dir = filepath.Join(dir, web.Root)
	clean := path.Clean(requestPath)
	candidates := []string{clean}
	if clean == "/" {
		candidates = []string{"/" + web.Entry}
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
	if web.SPAFallback && path.Ext(clean) == "" {
		return filepath.Join(dir, filepath.FromSlash(web.Entry))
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

// releaseLabel pairs the internal sequence used by older clients with the displayed version.
type releaseLabel struct {
	number  int
	version string
}

// numberIndex resolves the release, config, deployment and user names a deployment row shows.
type numberIndex struct {
	ctx         context.Context
	repo        *repository.Store
	appID       int64
	releases    map[int64]releaseLabel
	configs     map[int64]int
	deployments map[int64]int
	users       map[int64]string
}

func newNumberIndex(ctx context.Context, repo *repository.Store, appID int64) *numberIndex {
	return &numberIndex{ctx: ctx, repo: repo, appID: appID, users: map[int64]string{}}
}

// load indexes release labels and historical identifiers once per deployment list.
func (n *numberIndex) load() error {
	if n.releases != nil {
		return nil
	}
	n.releases, n.configs, n.deployments = map[int64]releaseLabel{}, map[int64]int{}, map[int64]int{}
	releases, err := n.repo.SubApp.Releases(n.ctx, n.appID)
	if err != nil {
		return err
	}
	for _, r := range releases {
		n.releases[r.ID] = releaseLabel{number: r.Number, version: r.Version}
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
		ReleaseNumber: n.releases[record.ReleaseID].number, ReleaseVersion: n.releases[record.ReleaseID].version,
		ConfigNumber: n.configs[record.EffectiveConfigID()],
		Error:        record.Error, DeployedBy: name, CreatedAt: record.CreatedAt, FinishedAt: record.FinishedAt,
	}
	if record.RollbackOf != nil {
		view.RollbackOf = n.deployments[*record.RollbackOf]
	}
	return view, json.Unmarshal(record.Steps, &view.Steps)
}

// ApplyPermissions saves an immutable revision of the running configuration, without
// changing the runtime inputs, instance identity, network grants or active route.
func (s *Service) ApplyPermissions(ctx context.Context, userID, id int64, in subapp_req.PermissionRequest) (subapp_resp.ConfigResponse, error) {
	var zero subapp_resp.ConfigResponse
	if !s.publication.TryLock() {
		return zero, subapp_domain.ErrDraining
	}
	defer s.publication.Unlock()
	if !s.ready {
		return zero, subapp_domain.ErrComponentsPending
	}
	var live repository.SubAppLive
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		if app.Stopped || app.CurrentDeploymentID == nil || *app.CurrentDeploymentID != in.DeploymentID {
			return subapp_domain.ErrConflict
		}
		rows, err := tx.SubApp.Live(ctx, id)
		if err != nil {
			return err
		}
		if len(rows) != 1 || rows[0].Config.ID != in.BaseID {
			return subapp_domain.ErrConflict
		}
		live = rows[0]
		latest, err := tx.SubApp.LatestConfig(ctx, id)
		if err != nil {
			return err
		}
		if latest.ID != in.BaseID {
			return subapp_domain.ErrConflict
		}
		manifest, err := subapp_domain.ParseManifest(live.Release.Manifest)
		if err != nil {
			return err
		}
		if len(manifest.Scopes) == 0 {
			return subapp_domain.ErrInvalid
		}
		if err := manifest.ValidateGrants(in.Scopes); err != nil {
			return err
		}
		// Secrets are bound to their configuration number. Reseal even when no variable changed.
		draft := configDraft{scopes: slices.Sorted(slices.Values(in.Scopes))}
		if draft.secrets, err = s.openSecrets(live.Config); err != nil {
			return err
		}
		for _, pair := range []struct {
			raw json.RawMessage
			dst any
		}{
			{live.Config.Env, &draft.env}, {live.Config.Egress, &draft.egress}, {live.Config.Resources, &draft.resources}, {live.Config.Uses, &draft.uses},
		} {
			if err = json.Unmarshal(pair.raw, pair.dst); err != nil {
				return err
			}
		}
		saved, err := s.sealConfig(draft, idgen.Next(), id, live.Release.ID, latest.Number+1, userID)
		if err != nil {
			return err
		}
		if err = tx.SubApp.CreateConfig(ctx, &saved); err != nil {
			return err
		}
		if err = tx.SubApp.SetPermissions(ctx, id, in.DeploymentID, in.BaseID, saved.ID); err != nil {
			return err
		}
		live.Config = saved
		return addEvent(ctx, tx, id, subapp_domain.EventConfig, subapp_domain.LevelInfo, fmt.Sprintf("应用权限已更新至配置快照 #%d", saved.Number))
	})
	if err != nil {
		// A database failure may have lost the commit response. Never retain stale admission.
		if !errors.Is(err, subapp_domain.ErrConflict) && !errors.Is(err, subapp_domain.ErrInvalid) {
			s.withdrawActions(id)
			s.ready = false
		}
		return zero, err
	}
	s.withdrawActions(id)
	if err = s.publishActions(live); err != nil {
		s.ready = false
		return zero, err
	}
	s.changed(id)
	return configView(live.Config, live.Config.ID)
}
