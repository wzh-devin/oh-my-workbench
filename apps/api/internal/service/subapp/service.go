// Package subapp manages sub-apps: releases, configuration versions, deployments and health.
package subapp

import (
	"context"
	"crypto/cipher"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Options configures the service.
type Options struct {
	Parent                     context.Context // Process lifetime for builds that outlive the HTTP request.
	BuilderSocket              string
	BuilderApps                []string
	SystemApps                 []*SystemApp // Explicit catalog for embedders. The server discovers bundles and approved projects.
	WorkspaceStorage           workspace.StorageClient
	SystemRoot                 string
	SystemSourceRoot           string
	AllowCalls                 bool // The private action listener is configured for application callers.
	CatalogURL, DeployerSocket string
	// Root holds releases/ and staging/; it must be on one filesystem so a release moves into place atomically.
	Root string
	// Domain is the parent of app subdomains, with an optional port, e.g. apps.example.net. Empty disables the gateway.
	Domain string
	// Scheme is http or https for app URLs.
	Scheme        string
	EncryptionKey string
	Registry      appruntime.Registry
}

// Service manages sub-apps.
type Service struct {
	builds       sync.WaitGroup
	deployments  *protocol.Client[protocol.AppSpec]
	identityJWKS []byte
	directory    actionDirectory
	creation     sync.Mutex
	publication  sync.Mutex
	routes       Publisher
	ready        bool
	active       map[int64]appgateway.Deployment
	repo         *repository.Store
	cipher       cipher.AEAD
	opts         Options
	// changed notifies the gateway that an app's live state changed.
	changed func(appID int64)
}

// NewService discovers trusted system entries and prepares the release store and configuration cipher.
func NewService(repo *repository.Store, opts Options) (*Service, error) {
	key, err := credentialkey.Decode(opts.EncryptionKey)
	if err != nil {
		return nil, err
	}
	if opts.SystemApps == nil {
		opts.SystemApps, err = discoverSystemApps(opts)
		if err != nil {
			return nil, err
		}
	}
	seen := map[string]bool{}
	for _, app := range opts.SystemApps {
		if !subapp_domain.SlugPattern.MatchString(app.ID) || app.Name == "" || seen[app.ID] {
			return nil, fmt.Errorf("invalid packaged application %q", app.ID)
		}
		seen[app.ID] = true
	}
	s := &Service{repo: repo, opts: opts, changed: func(int64) {}}
	if opts.DeployerSocket != "" {
		s.deployments = protocol.NewClient[protocol.AppSpec](opts.DeployerSocket, protocol.Application)
	}
	if key != nil {
		if s.cipher, err = credentialkey.NewCipher(key); err != nil {
			return nil, err
		}
	}
	for _, dir := range []string{s.releasesDir(), s.stagingDir()} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("创建子应用目录失败: %w", err)
		}
	}
	return s, nil
}

// OnChange registers the gateway's cache invalidation.
func (s *Service) OnChange(fn func(appID int64)) { s.changed = fn }

// Domain returns the subdomain parent, empty when the gateway is off.
func (s *Service) Domain() string { return s.opts.Domain }

// Scheme returns the URL scheme of app subdomains.
func (s *Service) Scheme() string { return s.opts.Scheme }

// ReleaseDir is where a release's files live.
func (s *Service) ReleaseDir(appID int64, digest string) string {
	return filepath.Join(s.releasesDir(), fmt.Sprint(appID), digest)
}

func (s *Service) releasesDir() string { return filepath.Join(s.opts.Root, "releases") }
func (s *Service) stagingDir() string  { return filepath.Join(s.opts.Root, "staging") }

// AppURL is the address an app is served at, empty when the gateway is off.
func (s *Service) AppURL(slug string) string {
	if s.opts.Domain == "" {
		return ""
	}
	return s.opts.Scheme + "://" + slug + "." + s.opts.Domain + "/"
}

// List returns the apps page.
func (s *Service) List(ctx context.Context) (subapp_resp.AppListResponse, error) {
	apps, err := s.repo.SubApp.Apps(ctx)
	if err != nil {
		return subapp_resp.AppListResponse{}, err
	}
	stats, err := s.repo.SubApp.Stats(ctx, time.Now())
	if err != nil {
		return subapp_resp.AppListResponse{}, err
	}
	items := make([]subapp_resp.AppSummaryResponse, 0, len(apps))
	for _, app := range apps {
		items = append(items, s.summary(app, stats[app.ID]))
	}
	return subapp_resp.AppListResponse{Gateway: subapp_resp.GatewayResponse{BuilderApps: s.opts.BuilderApps, Enabled: s.opts.Domain != "", Domain: s.opts.Domain}, Items: items}, nil
}

// Installed projects My Apps as either live page routes or market installation records.
// Navigation always uses the serving release, even when a different catalog package is pending.
func (s *Service) Installed(ctx context.Context, navigation bool) ([]subapp_resp.MarketEntryResponse, error) {
	entries := make([]subapp_resp.MarketEntryResponse, 0, len(s.opts.SystemApps))
	// Keep switches in their original order across the first install and later retries.
	slots := make(map[string]int)
	if !navigation {
		for _, system := range s.opts.SystemApps {
			slots[system.ID] = len(entries)
			entries = append(entries, subapp_resp.MarketEntryResponse{ID: system.ID, Name: system.Name, Summary: system.Summary, Icon: system.Icon, External: true, System: true})
		}
	}
	apps, err := s.repo.SubApp.Apps(ctx)
	if err != nil {
		return nil, err
	}
	for _, app := range apps {
		system := s.installedSystem(app)
		entry := subapp_resp.MarketEntryResponse{
			System: system != nil, ID: app.Slug, Name: app.Name, Summary: app.ReleaseDescription,
			Icon: app.Icon, External: true, Installation: fmt.Sprint(app.ID), Published: app.CurrentDeploymentID != nil,
		}
		if navigation {
			if !entry.Published || app.Stopped {
				continue
			}
			entry.ReleaseID, entry.InstalledDigest, entry.Version = fmt.Sprint(app.DisplayReleaseID), app.DisplayDigest, app.DisplayVersion
		} else if app.SystemSource && system != nil {
			// A source installation has no catalog ZIP. Show its live or latest built release.
			if app.DisplayReleaseID != 0 {
				entry.ReleaseID, entry.InstalledDigest, entry.Version = fmt.Sprint(app.DisplayReleaseID), app.DisplayDigest, app.DisplayVersion
			} else {
				entry.Icon = system.Icon
			}
		} else if app.CatalogReleaseID != nil {
			entry.ReleaseID, entry.InstalledDigest, entry.Version = fmt.Sprint(*app.CatalogReleaseID), app.CatalogDigest, app.CatalogVersion
		} else {
			continue
		}
		// Older releases can have a saved catalog summary but no manifest description.
		if entry.Summary == "" {
			entry.Summary = app.Summary
		}
		if entry.Published && !app.Stopped {
			manifest, err := s.repo.SubApp.ServingManifest(ctx, app.Slug, app.ID, *app.CurrentDeploymentID)
			if err != nil {
				return nil, err
			}
			entry.Enabled = true
			entry.Deployment = fmt.Sprint(*app.CurrentDeploymentID)
			s.directory.mu.RLock()
			if current := s.directory.apps[app.ID]; current != nil && current.deployment == *app.CurrentDeploymentID {
				entry.Capabilities = map[string]string{}
				for _, op := range current.app.Actions {
					if name := op.Binding.Capability; name != "" {
						entry.Capabilities[name] = string(op.Effect)
					}
				}
			}
			s.directory.mu.RUnlock()
			if nav := manifest.Navigation; nav != nil {
				entry.Href = "/apps/open?" + url.Values{"app": {app.Slug}, "installation": {entry.Installation}, "return": {nav.Path}}.Encode()
			}
		}
		if navigation && entry.Href == "" {
			continue
		}
		if slot, ok := slots[app.Slug]; ok {
			entries[slot] = entry
		} else {
			entries = append(entries, entry)
		}
	}
	return entries, nil
}

// summary reports build and deployment progress separately from the live version and its probes.
func (s *Service) summary(app repository.SubApp, stat repository.SubAppStats) subapp_resp.AppSummaryResponse {
	system := s.installedSystem(app)
	item := subapp_resp.AppSummaryResponse{
		System: system != nil || app.SystemSource, ID: app.ID, Slug: app.Slug, Name: app.Name, Icon: app.Icon, Summary: app.Summary,
		URL: s.AppURL(app.Slug), LiveRelease: stat.LiveRelease, LiveVersion: stat.LiveVersion, LiveConfig: stat.LiveConfig,
		ActiveBuildPhase: stat.ActiveBuildPhase, Requests24h: stat.Requests24h, Version: app.Version, UpdatedAt: app.UpdatedAt,
	}
	if app.SystemSource && system != nil && app.DisplayReleaseID == 0 {
		item.Icon = system.Icon
	}
	if item.Summary == "" {
		item.Summary = app.ReleaseDescription
	}
	if stat.LatestRelease > stat.LiveRelease {
		item.PendingRelease = stat.LatestRelease
		item.PendingVersion = stat.LatestVersion
	}
	if stat.ChecksTotal > 0 {
		ratio := float64(stat.ChecksOK) / float64(stat.ChecksTotal)
		item.Availability = &ratio
	}
	if stat.LastNumber != nil {
		item.LastDeployment = &subapp_resp.DeploymentSummaryResponse{Phase: stat.LastPhase, Number: *stat.LastNumber, Status: *stat.LastStatus, CreatedAt: *stat.LastDeployedAt}
	}
	item.LastCheckedAt = stat.LastCheckedAt
	switch {
	case app.CurrentDeploymentID == nil && item.LastDeployment != nil && item.LastDeployment.Status == subapp_domain.DeploymentFailed:
		item.Status = subapp_domain.AppFailed
	case app.CurrentDeploymentID == nil:
		item.Status = subapp_domain.AppDraft
	case app.Stopped:
		item.Status = subapp_domain.AppStopped
	default:
		// A sleeping route intentionally receives no probes. Never reuse a pre-sleep result to claim uptime.
		s.publication.Lock()
		route, ready := s.active[app.ID], s.ready
		s.publication.Unlock()
		switch {
		case !ready || route.DeploymentID != *app.CurrentDeploymentID:
			item.Status, item.StatusDetail = subapp_domain.AppUnknown, "等待网关同步"
		case route.Wake:
			item.Status, item.StatusDetail = subapp_domain.AppSleeping, "访问时自动唤醒"
		case !route.Serving:
			item.Status, item.StatusDetail = subapp_domain.AppUnhealthy, "服务路由不可用"
		case stat.LastCheckedAt == nil:
			item.Status, item.StatusDetail = subapp_domain.AppUnknown, "等待首次检查"
		case time.Since(*stat.LastCheckedAt) > 3*time.Minute:
			// Probes run once a minute. Allow scheduling jitter without showing stale results as current.
			item.Status, item.StatusDetail = subapp_domain.AppUnknown, "检查已超时"
		case !*stat.LastCheckOK:
			item.Status, item.StatusDetail = subapp_domain.AppUnhealthy, stat.LastCheckDetail
		default:
			item.Status = subapp_domain.AppRunning
		}
	}
	return item
}

// Get returns the selected build source and the revision actually serving the app.
func (s *Service) Get(ctx context.Context, id int64) (subapp_resp.AppDetailResponse, error) {
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	stats, err := s.repo.SubApp.Stats(ctx, time.Now())
	if err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	detail := subapp_resp.AppDetailResponse{CatalogReleaseID: app.CatalogReleaseID, AppSummaryResponse: s.summary(app, stats[app.ID]), CreatedAt: app.CreatedAt}
	detail.NextReleaseVersion, err = s.repo.SubApp.NextReleaseVersion(ctx, id)
	if err != nil {
		return detail, err
	}
	system := s.installedSystem(app)
	detail.SystemSource = app.SystemSource || system != nil && system.SourceRoot != ""
	source, err := s.configuredSource(app)
	if err != nil {
		return detail, err
	}
	detail.BuildEnabled = s.buildEnabled(app)
	if source.Kind == subapp_domain.SourceBuild {
		detail.BuildEnabled = s.opts.WorkspaceStorage != nil
	}
	if source.Kind != "" {
		detail.BuildSource, err = json.Marshal(source)
		if err != nil {
			return detail, err
		}
	}
	if app.CurrentDeploymentID != nil {
		live, err := s.repo.SubApp.Live(ctx, app.ID)
		if err != nil {
			return detail, err
		}
		if len(live) == 1 {
			manifest, err := subapp_domain.ParseManifest(live[0].Release.Manifest)
			if err != nil {
				return detail, err
			}
			detail.LiveReleaseID = live[0].Release.ID
			detail.LiveDeploymentID = live[0].Deployment.ID
			detail.LiveManifest = &manifest
			if len(live[0].Release.Provenance) > 0 {
				var input subapp_domain.NodeBuild
				if err := json.Unmarshal(live[0].Release.Provenance, &input); err != nil {
					return detail, err
				}
				detail.LiveRevision = input.Revision
			} else if live[0].Release.Source == subapp_domain.SourceBuild && manifest.Components.API == nil {
				detail.LiveRevision = "sha256:" + live[0].Release.Digest
			}
		}
	}
	return detail, nil
}

// newApp validates the shared application identity before any workspace writes.
func (s *Service) newApp(input subapp_req.CreateAppRequest) (repository.SubApp, error) {
	slug := strings.ToLower(strings.TrimSpace(input.Slug))
	if !subapp_domain.SlugPattern.MatchString(slug) || strings.Contains(slug, "--") {
		return repository.SubApp{}, fmt.Errorf("%w：子域名需要 3–32 位小写字母、数字或连字符，以字母开头", subapp_domain.ErrInvalid)
	}
	if subapp_domain.ReservedSlugs[slug] || s.systemApp(slug) != nil {
		return repository.SubApp{}, subapp_domain.ErrSlugReserved
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return repository.SubApp{}, fmt.Errorf("%w：请输入名称", subapp_domain.ErrInvalid)
	}
	now := time.Now()
	app := repository.SubApp{ID: idgen.Next(), Slug: slug, Name: name, Summary: strings.TrimSpace(input.Summary), Version: 1, CreatedAt: now, UpdatedAt: now}
	return app, nil
}

// Create adds an app before its first release.
func (s *Service) Create(ctx context.Context, userID int64, input subapp_req.CreateAppRequest) (subapp_resp.AppDetailResponse, error) {
	app, err := s.newApp(input)
	if err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	app.CreatedBy = userID
	if err := s.repo.SubApp.CreateApp(ctx, &app); err != nil {
		if errors.Is(err, subapp_domain.ErrConflict) {
			return subapp_resp.AppDetailResponse{}, subapp_domain.ErrSlugTaken
		}
		return subapp_resp.AppDetailResponse{}, err
	}
	return s.Get(ctx, app.ID)
}

// Update renames an app.
func (s *Service) Update(ctx context.Context, id int64, input subapp_req.UpdateAppRequest) (subapp_resp.AppDetailResponse, error) {
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	if app.Version != input.Version {
		return subapp_resp.AppDetailResponse{}, subapp_domain.ErrConflict
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return subapp_resp.AppDetailResponse{}, fmt.Errorf("%w：请输入名称", subapp_domain.ErrInvalid)
	}
	app.Name, app.Summary, app.UpdatedAt = name, strings.TrimSpace(input.Summary), time.Now()
	if err := s.repo.SubApp.UpdateApp(ctx, &app); err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	return s.Get(ctx, id)
}

// Delete withdraws a standalone installation and removes its history and releases, keeping the market package.
func (s *Service) Delete(ctx context.Context, id int64) error {
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return err
	}
	// Match the lock order of setSystemEnabled and serialize removal with PrepareSystem.
	if system := s.systemApp(app.Slug); system != nil {
		if !system.transition.TryLock() {
			return subapp_domain.ErrConflict
		}
		defer system.transition.Unlock()
	}
	if !s.publication.TryLock() {
		return subapp_domain.ErrConflict
	}
	defer s.publication.Unlock()
	if err := s.stop(ctx, id, true); err != nil {
		return err
	}
	if err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		if app.CurrentDeploymentID != nil && !app.Stopped {
			return subapp_domain.ErrConflict
		}
		return tx.SubApp.DeleteApp(ctx, id)
	}); err != nil {
		return err
	}
	s.changed(id)
	return os.RemoveAll(filepath.Join(s.releasesDir(), fmt.Sprint(id)))
}

// Events lists an app's events.
func (s *Service) Events(ctx context.Context, id int64, input subapp_req.EventsRequest) ([]subapp_resp.EventResponse, error) {
	if _, err := s.repo.SubApp.App(ctx, id); err != nil {
		return nil, err
	}
	limit := input.Limit
	if limit == 0 {
		limit = 100
	}
	records, err := s.repo.SubApp.Events(ctx, id, input.Kind, limit)
	if err != nil {
		return nil, err
	}
	return eventViews(records), nil
}

func eventViews(records []repository.SubAppEvent) []subapp_resp.EventResponse {
	items := make([]subapp_resp.EventResponse, 0, len(records))
	for _, record := range records {
		items = append(items, subapp_resp.EventResponse{ID: record.ID, Kind: record.Kind, Level: record.Level, Message: record.Message, CreatedAt: record.CreatedAt})
	}
	return items
}

// addEvent records an event in the given store, usually inside the transaction that caused it.
func addEvent(ctx context.Context, store *repository.Store, appID int64, kind, level, message string) error {
	return store.SubApp.AddEvent(ctx, &repository.SubAppEvent{ID: idgen.Next(), AppID: appID, Kind: kind, Level: level, Message: message, CreatedAt: time.Now()})
}
