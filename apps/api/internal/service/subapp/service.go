// Package subapp manages sub-apps: releases, configuration versions, deployments and health.
package subapp

import (
	"context"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Options configures the service.
type Options struct {
	// Root holds releases/ and staging/; it must be on one filesystem so a release moves into place atomically.
	Root string
	// Domain is the parent of app subdomains, with an optional port, e.g. apps.example.net. Empty disables the gateway.
	Domain string
	// Scheme is http or https for app URLs.
	Scheme        string
	EncryptionKey string
	// DeploymentCredentials enables token issuance for isolated lifecycle tests.
	DeploymentCredentials bool
	// Runtime runs Deno apps in containers; nil leaves server apps undeployable with a clear message.
	Runtime  *appruntime.Driver
	Registry appruntime.Registry
}

// Service manages sub-apps.
type Service struct {
	repo          *repository.Store
	cipher        cipher.AEAD
	deploymentKey []byte
	opts          Options
	// Keep the local handover serialized through container replacement without blocking unrelated apps.
	deploying sync.Map
	gates     sync.Map
	// changed notifies the gateway that an app's live state changed.
	changed func(appID int64)
	runtime *appruntime.Driver
	inst    instances
}

// NewService prepares release directories and derives a distinct internal signing key only for credential rehearsal.
func NewService(repo *repository.Store, opts Options) (*Service, error) {
	key, err := credentialkey.Decode(opts.EncryptionKey)
	if err != nil {
		return nil, err
	}
	s := &Service{repo: repo, opts: opts, changed: func(int64) {}, runtime: opts.Runtime, inst: instances{byApp: map[int64]*instance{}}}
	if key != nil {
		if s.cipher, err = credentialkey.NewCipher(key); err != nil {
			return nil, err
		}
	}
	if opts.DeploymentCredentials {
		if key == nil {
			return nil, credentialkey.ErrUnavailable
		}
		s.deploymentKey, err = hkdf.Key(sha256.New, key, nil, "omw/subapp/deployment/v1", 32)
		if err != nil {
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
	return subapp_resp.AppListResponse{Gateway: subapp_resp.GatewayResponse{Enabled: s.opts.Domain != "", Domain: s.opts.Domain}, Items: items}, nil
}

// summary builds an apps-page row and derives the app's status.
func (s *Service) summary(app repository.SubApp, stat repository.SubAppStats) subapp_resp.AppSummaryResponse {
	item := subapp_resp.AppSummaryResponse{
		ID: app.ID, Slug: app.Slug, Name: app.Name, Summary: app.Summary, Runtime: app.Runtime,
		URL: s.AppURL(app.Slug), LiveRelease: stat.LiveRelease, LiveConfig: stat.LiveConfig,
		Requests24h: stat.Requests24h, Version: app.Version, UpdatedAt: app.UpdatedAt,
	}
	if stat.LatestRelease > stat.LiveRelease {
		item.PendingRelease = stat.LatestRelease
	}
	if stat.ChecksTotal > 0 {
		ratio := float64(stat.ChecksOK) / float64(stat.ChecksTotal)
		item.Availability = &ratio
	}
	if stat.LastNumber != nil {
		item.LastDeployment = &subapp_resp.DeploymentSummaryResponse{Number: *stat.LastNumber, Status: *stat.LastStatus, CreatedAt: *stat.LastDeployedAt}
	}
	switch {
	case app.CurrentDeploymentID == nil && item.LastDeployment != nil && item.LastDeployment.Status == subapp_domain.DeploymentFailed:
		item.Status = subapp_domain.AppFailed
	case app.CurrentDeploymentID == nil:
		item.Status = subapp_domain.AppDraft
	case app.Stopped:
		item.Status = subapp_domain.AppStopped
	case stat.LastCheckOK != nil && !*stat.LastCheckOK:
		item.Status = subapp_domain.AppUnhealthy
	default:
		item.Status = subapp_domain.AppRunning
	}
	return item
}

// Get returns the header of the app tabs.
func (s *Service) Get(ctx context.Context, id int64) (subapp_resp.AppDetailResponse, error) {
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	stats, err := s.repo.SubApp.Stats(ctx, time.Now())
	if err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	detail := subapp_resp.AppDetailResponse{AppSummaryResponse: s.summary(app, stats[app.ID]), CreatedAt: app.CreatedAt}
	if app.CurrentDeploymentID != nil {
		live, err := s.repo.SubApp.Live(ctx, app.ID)
		if err != nil {
			return detail, err
		}
		if len(live) == 1 {
			manifest, err := decodeManifest(live[0].Release.Manifest)
			if err != nil {
				return detail, err
			}
			detail.LiveDeploymentID = live[0].Deployment.ID
			detail.LiveManifest = &manifest
		}
	}
	return detail, nil
}

// Create adds an app before its first release.
func (s *Service) Create(ctx context.Context, userID int64, input subapp_req.CreateAppRequest) (subapp_resp.AppDetailResponse, error) {
	slug := strings.ToLower(strings.TrimSpace(input.Slug))
	if !subapp_domain.SlugPattern.MatchString(slug) || strings.Contains(slug, "--") {
		return subapp_resp.AppDetailResponse{}, fmt.Errorf("%w：子域名需要 3–32 位小写字母、数字或连字符，以字母开头", subapp_domain.ErrInvalid)
	}
	if subapp_domain.ReservedSlugs[slug] {
		return subapp_resp.AppDetailResponse{}, subapp_domain.ErrSlugReserved
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return subapp_resp.AppDetailResponse{}, fmt.Errorf("%w：请输入名称", subapp_domain.ErrInvalid)
	}
	now := time.Now()
	app := repository.SubApp{ID: idgen.Next(), Slug: slug, Name: name, Summary: strings.TrimSpace(input.Summary), CreatedBy: userID, Version: 1, CreatedAt: now, UpdatedAt: now}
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

// SetStopped changes serving status and revokes credentials before attempting Docker removal.
func (s *Service) SetStopped(ctx context.Context, id int64, stopped bool) (subapp_resp.AppDetailResponse, error) {
	gate := s.requestGate(id)
	if !gate.TryAcquire(allRequests) {
		return subapp_resp.AppDetailResponse{}, subapp_domain.ErrConflict
	}
	defer gate.Release(allRequests)
	var deploymentID int64
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		if app.CurrentDeploymentID == nil {
			return subapp_domain.ErrNotDeployed
		}
		deploymentID = *app.CurrentDeploymentID
		if app.Stopped == stopped {
			return nil
		}
		app.Stopped, app.UpdatedAt = stopped, time.Now()
		if err := tx.SubApp.UpdateApp(ctx, &app); err != nil {
			return err
		}
		message := "已启用，网关恢复转发"
		if stopped {
			if err := tx.SubApp.RevokeDeployment(ctx, id, deploymentID); err != nil {
				return err
			}
			message = "已停用，访问将返回 503"
		}
		return addEvent(ctx, tx, id, subapp_domain.EventControl, subapp_domain.LevelInfo, message)
	})
	if err != nil {
		return subapp_resp.AppDetailResponse{}, err
	}
	s.changed(id)
	// A started app comes back on its next visit; a stopped one releases its container now.
	if stopped && s.runtime != nil {
		if err := s.stopDeployment(ctx, id, deploymentID); err != nil {
			return subapp_resp.AppDetailResponse{}, err
		}
	}
	return s.Get(ctx, id)
}

// Delete removes an app, its history, its container, its release files and its managed data.
func (s *Service) Delete(ctx context.Context, id int64) error {
	gate := s.requestGate(id)
	if !gate.TryAcquire(allRequests) {
		return subapp_domain.ErrConflict
	}
	defer gate.Release(allRequests)
	if err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		// Keep the database ownership record until Docker has confirmed removal, even after a restart.
		if app.Runtime == subapp_domain.RuntimeDeno {
			if s.runtime == nil {
				return subapp_domain.ErrRuntimeUnavailable
			}
			if err := s.stopDeployment(ctx, id, *app.CurrentDeploymentID); err != nil {
				return err
			}
		}
		return tx.SubApp.DeleteApp(ctx, id)
	}); err != nil {
		return err
	}
	s.changed(id)
	s.gates.Delete(id)
	// Releases, the managed SQLite data and the module cache all go with the app.
	for _, dir := range []string{s.releasesDir(), filepath.Join(s.opts.Root, "data"), filepath.Join(s.opts.Root, "volumes"), filepath.Join(s.opts.Root, "cache")} {
		if err := os.RemoveAll(filepath.Join(dir, fmt.Sprint(id))); err != nil {
			return err
		}
	}
	return nil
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

func decodeManifest(raw json.RawMessage) (subapp_domain.Manifest, error) {
	var manifest subapp_domain.Manifest
	return manifest, json.Unmarshal(raw, &manifest)
}
