package subapp

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	strict_json "sigs.k8s.io/json"
)

// SystemApp reserves a market entry even before its first installation.
type SystemApp struct {
	ID, Name   string
	transition sync.Mutex
}

// systemApp returns the platform-owned definition, never a remote catalog selection.
func (s *Service) systemApp(id string) *SystemApp {
	for _, app := range s.opts.SystemApps {
		if app.ID == id {
			return app
		}
	}
	return nil
}

// PrepareSystem imports a new pinned bundle only on request, leaving any live release and its grants untouched.
func (s *Service) PrepareSystem(ctx context.Context, user int64, key string) (resp.MarketEntryResponse, error) {
	var result resp.MarketEntryResponse
	system := s.systemApp(key)
	if system == nil {
		return result, domain.ErrNotFound
	}
	system.transition.Lock()
	defer system.transition.Unlock()
	app, err := s.repo.SubApp.AppBySlug(ctx, key)
	first := errors.Is(err, domain.ErrNotFound)
	if err != nil && !first {
		return result, err
	}
	if !first && app.CatalogReleaseID == nil {
		return result, domain.ErrSlugTaken
	}

	if s.opts.SystemRoot == "" {
		return result, fmt.Errorf("%w：未配置系统应用目录", domain.ErrCatalog)
	}
	base := filepath.Join(s.opts.SystemRoot, key)
	raw, err := os.ReadFile(base + ".json")
	if err != nil {
		return result, fmt.Errorf("%w：无法读取系统应用制品信息", domain.ErrCatalog)
	}
	var bundle domain.SystemBundle
	issues, err := strict_json.UnmarshalStrict(raw, &bundle)
	if err != nil || len(issues) != 0 || bundle.Installation <= 0 || bundle.Version == "" {
		return result, fmt.Errorf("%w：系统应用制品信息无效", domain.ErrCatalog)
	}
	if !first && bundle.Installation != app.ID {
		return result, fmt.Errorf("%w：安装编号与已登记的系统应用不一致", domain.ErrCatalog)
	}
	if first || app.CatalogDigest != bundle.SHA256 {
		pkg, err := os.ReadFile(base + ".zip")
		if err != nil || fmt.Sprintf("%x", sha256.Sum256(pkg)) != bundle.SHA256 {
			return result, fmt.Errorf("%w：系统应用包缺失或校验失败", domain.ErrCatalog)
		}
		if first {
			now := time.Now()
			app = repository.SubApp{ID: bundle.Installation, Slug: key, Name: system.Name, CreatedBy: user, Version: 1, CreatedAt: now, UpdatedAt: now}
		}
		item := catalogItem{system: true, ID: key, Name: system.Name, Version: bundle.Version, SHA256: bundle.SHA256}
		release, err := s.register(ctx, user, app, pkg, &item)
		if err != nil {
			return result, err
		}
		app.CatalogReleaseID, app.CatalogDigest, app.CatalogVersion = &release.ID, bundle.SHA256, bundle.Version
	}
	return resp.MarketEntryResponse{ID: key, Name: app.Name, External: true, System: true, Installation: fmt.Sprint(app.ID), ReleaseID: fmt.Sprint(*app.CatalogReleaseID), InstalledDigest: app.CatalogDigest, Version: app.CatalogVersion}, nil
}

// setSystemEnabled can only resume or stop an already published configuration.
func (s *Service) setSystemEnabled(ctx context.Context, system *SystemApp, enabled bool) error {
	system.transition.Lock()
	defer system.transition.Unlock()
	app, err := s.repo.SubApp.AppBySlug(ctx, system.ID)
	if err != nil && !errors.Is(err, domain.ErrNotFound) {
		return err
	}
	if err == nil && app.CatalogReleaseID == nil {
		return domain.ErrSlugTaken
	}
	if app.CurrentDeploymentID == nil {
		if enabled {
			return fmt.Errorf("%w：请先配置并发布应用", domain.ErrNotDeployed)
		}
		return nil
	}
	running := !app.Stopped
	if running == enabled {
		return nil
	}
	if _, err := s.SetStopped(ctx, app.ID, !enabled); err != nil || !enabled {
		return err
	}
	live, err := s.repo.SubApp.Live(ctx, app.ID)
	if err != nil {
		return err
	}
	if len(live) != 1 {
		return domain.ErrNotDeployed
	}
	return s.checkHealth(ctx, live[0])
}
