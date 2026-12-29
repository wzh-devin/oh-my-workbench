package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

var releaseVersionPattern = regexp.MustCompile(`^v(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)

// validateReleaseVersion accepts an automatic assignment or a canonical three-part version.
func validateReleaseVersion(version string) error {
	if version != "" && !releaseVersionPattern.MatchString(version) {
		return fmt.Errorf("%w：版本号格式应为 v1.0.0，每段最多 9 位数字", subapp_domain.ErrInvalid)
	}
	return nil
}

// checkBuildVersion rejects invalid or occupied names before starting an expensive build.
func (s *Service) checkBuildVersion(ctx context.Context, appID int64, version string) error {
	if err := validateReleaseVersion(version); err != nil || version == "" {
		return err
	}
	return s.repo.SubApp.CheckReleaseVersion(ctx, appID, version)
}

// Upload stores a release package. Uploading content identical to an existing release returns that release.
func (s *Service) Upload(ctx context.Context, userID, appID int64, data []byte, version string) (subapp_resp.ReleaseResponse, error) {
	app, err := s.repo.SubApp.App(ctx, appID)
	if err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
	if app.CatalogReleaseID != nil {
		return subapp_resp.ReleaseResponse{}, subapp_domain.ErrConflict
	}
	if err := validateReleaseVersion(version); err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
	return s.register(ctx, userID, app, data, registration{source: subapp_domain.SourceUpload, version: version})
}

// registration keeps the display version separate from the immutable artifact identity.
type registration struct {
	// First publication registers the app, release and session grant in one transaction.
	agentBuild *repository.SubAppBuild
	onCreate   func(context.Context, *repository.Store, string, int64) error
	item       *catalogItem
	source     string
	provenance json.RawMessage
	version    string
}

// register commits the installation, immutable release and any synchronous Agent build together.
func (s *Service) register(ctx context.Context, userID int64, app repository.SubApp, data []byte, in registration) (subapp_resp.ReleaseResponse, error) {
	item, source, provenance := in.item, in.source, in.provenance
	appID := app.ID
	unpacked, err := extractRelease(s.stagingDir(), data)
	if err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
	defer os.RemoveAll(unpacked.dir)
	manifest, err := json.Marshal(unpacked.manifest)
	if err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
	var pin subapp_domain.ImagePin
	c := unpacked.manifest.Components
	if source == subapp_domain.SourceBuild && c.API != nil && (provenance == nil || !strings.HasPrefix(c.API.Image, subapp_domain.WorkspaceRepository+"@sha256:")) {
		return subapp_resp.ReleaseResponse{}, subapp_domain.ErrManifestInvalid
	}
	// A source build cannot change a trusted system application's identity or remove its entry.
	systemName := ""
	if item != nil && item.system {
		systemName = item.Name
	} else if provenance != nil {
		if system := s.systemApp(app.Slug); system != nil {
			systemName = system.Name
		}
	}
	if systemName != "" && (c.API == nil || unpacked.manifest.Navigation == nil || unpacked.manifest.Name != systemName) {
		return subapp_resp.ReleaseResponse{}, subapp_domain.ErrManifestInvalid
	}
	label := "web"
	if c.API != nil {
		if item != nil && item.system || provenance != nil {
			// Only the platform bundle and private build node may supply preloaded pins.
			// The node independently checks the repository, platform and local image.
			_, digest, ok := strings.Cut(c.API.Image, "@")
			if !ok {
				return subapp_resp.ReleaseResponse{}, subapp_domain.ErrManifestInvalid
			}
			pin = subapp_domain.ImagePin{ImageDigest: digest, Platform: "linux/" + runtime.GOARCH}
			_, err = s.opts.Registry.PinnedReference(c.API.Image, pin)
		} else {
			pin, err = s.opts.Registry.Resolve(ctx, c.API.Image)
		}
		if err != nil {
			return subapp_resp.ReleaseResponse{}, err
		}
		label = "api"
		if c.Web != nil {
			label = "web + api"
		}
	}
	// Resolve even a repeated upload before deduplication: tags can move between releases.
	unpacked.digest = subapp_domain.ComponentDigest(manifest, unpacked.webDigest, pin)
	record := repository.SubAppRelease{
		Provenance: provenance, ID: idgen.Next(), AppID: appID, Digest: unpacked.digest, SizeBytes: unpacked.sizeBytes, FileCount: unpacked.fileCount,
		Manifest: manifest, WebDigest: unpacked.webDigest, ImagePin: pin, Source: source, CreatedBy: userID, CreatedAt: time.Now(),
	}
	err = s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		if in.onCreate != nil || item != nil && app.CatalogReleaseID == nil {
			if err := tx.SubApp.CreateApp(ctx, &app); err != nil {
				if in.onCreate != nil && errors.Is(err, subapp_domain.ErrConflict) {
					return subapp_domain.ErrSlugTaken
				}
				return err
			}
			if in.onCreate != nil {
				if err := in.onCreate(ctx, tx, appaction.InstalledPrefix+app.Slug, app.ID); err != nil {
					return err
				}
			}
		} else {
			locked, err := tx.SubApp.LockApp(ctx, appID)
			if err != nil {
				return err
			}
			if (item != nil || provenance != nil || source == subapp_domain.SourceBuild) && locked.Version != app.Version {
				return subapp_domain.ErrConflict
			}
			app = locked
		}
		// Recheck the label under the app lock before moving files. Another build may have won during assembly.
		existing, lookupErr := tx.SubApp.ReleaseByDigest(ctx, appID, record.Digest)
		if lookupErr != nil && !errors.Is(lookupErr, subapp_domain.ErrNotFound) {
			return lookupErr
		}
		if in.version != "" && existing.Version != in.version {
			if err := tx.SubApp.CheckReleaseVersion(ctx, appID, in.version); err != nil {
				return err
			}
		}
		if lookupErr == nil {
			// Repeated content keeps its original name, even if the form suggested a new patch.
			record = existing
		} else {
			record.Version = in.version
			if record.Version == "" {
				record.Version, err = tx.SubApp.NextReleaseVersion(ctx, appID)
				if err != nil {
					return err
				}
				if record.Version == "" {
					return fmt.Errorf("%w：无法继续自动递增，请手动指定版本号", subapp_domain.ErrInvalid)
				}
			}
			target := s.ReleaseDir(appID, record.Digest)
			if _, statErr := os.Stat(target); errors.Is(statErr, os.ErrNotExist) {
				if err := os.MkdirAll(s.ReleaseDir(appID, ""), 0o755); err != nil {
					return err
				}
				if err := os.Rename(unpacked.dir, target); err != nil {
					return err
				}
			} else if statErr != nil {
				return statErr
			}
			if record.Number, err = tx.SubApp.NextNumber(ctx, record.TableName(), appID); err != nil {
				return err
			}
			if err := tx.SubApp.CreateRelease(ctx, &record); err != nil {
				return err
			}
		}
		if job := in.agentBuild; job != nil {
			// An earlier workspace release can acquire its binding on explicit republication.
			if len(app.BuildSource) == 0 {
				app.BuildSource = job.Source
				app.UpdatedAt = time.Now()
				if err := tx.SubApp.UpdateApp(ctx, &app); err != nil {
					return err
				}
			}
			finished := time.Now()
			job.FinishedAt, job.ReleaseID, job.Phase = &finished, &record.ID, subapp_domain.BuildReady
			job.Message = record.Version + " 已就绪，当前部署保持不变"
			if err := tx.SubAppBuild.CreateBuild(ctx, job); err != nil {
				return err
			}
		}
		if item != nil {
			app.CatalogReleaseID = &record.ID
			app.CatalogVersion = item.Version
			app.CatalogDigest = item.SHA256
			app.UpdatedAt = time.Now()
			if err := tx.SubApp.UpdateApp(ctx, &app); err != nil {
				return err
			}
		} else if lookupErr == nil {
			return nil
		}
		message := fmt.Sprintf("登记版本 %s（%s，%d 个文件）", record.Version, label, unpacked.fileCount)
		return addEvent(ctx, tx, appID, subapp_domain.EventRelease, subapp_domain.LevelInfo, message)
	})
	if err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
	return s.releaseView(ctx, record)
}

// Releases lists an app's releases.
func (s *Service) Releases(ctx context.Context, appID int64) ([]subapp_resp.ReleaseResponse, error) {
	app, err := s.repo.SubApp.App(ctx, appID)
	if err != nil {
		return nil, err
	}
	liveRelease, err := s.liveReleaseID(ctx, app)
	if err != nil {
		return nil, err
	}
	records, err := s.repo.SubApp.Releases(ctx, appID)
	if err != nil {
		return nil, err
	}
	items := make([]subapp_resp.ReleaseResponse, 0, len(records))
	for _, record := range records {
		view, err := releaseView(record, liveRelease)
		if err != nil {
			return nil, err
		}
		items = append(items, view)
	}
	return items, nil
}

// DeployDraft returns what the deploy wizard starts from: the release, the latest config and the live release.
func (s *Service) DeployDraft(ctx context.Context, appID, releaseID int64) (subapp_resp.DeployDraftResponse, error) {
	app, err := s.repo.SubApp.App(ctx, appID)
	if err != nil {
		return subapp_resp.DeployDraftResponse{}, err
	}
	record, err := s.repo.SubApp.Release(ctx, appID, releaseID)
	if err != nil {
		return subapp_resp.DeployDraftResponse{}, err
	}
	draft := subapp_resp.DeployDraftResponse{}
	var liveRelease, liveConfig int64
	if app.CurrentDeploymentID != nil {
		d, err := s.repo.SubApp.Deployment(ctx, appID, *app.CurrentDeploymentID)
		if err != nil {
			return draft, err
		}
		liveRelease, liveConfig = d.ReleaseID, d.EffectiveConfigID()
		if !app.Stopped {
			draft.LiveDeploymentID = d.ID
		}
	}
	if draft.Release, err = releaseView(record, liveRelease); err != nil {
		return draft, err
	}
	draft.DraftSettings, err = s.draftSettings(ctx, appID, liveConfig, draft.Release.Manifest)
	if err != nil {
		return draft, err
	}
	if liveRelease != 0 && liveRelease != releaseID {
		live, err := s.repo.SubApp.Release(ctx, appID, liveRelease)
		if err != nil {
			return draft, err
		}
		view, err := releaseView(live, liveRelease)
		if err != nil {
			return draft, err
		}
		draft.Live = &view
	}
	return draft, nil
}

// draftSettings applies the same defaults, grant availability and redaction to both editors.
func (s *Service) draftSettings(ctx context.Context, appID, liveConfig int64, manifest subapp_domain.Manifest) (subapp_resp.DraftSettings, error) {
	var draft subapp_resp.DraftSettings
	draft.AvailableUses = s.availableUses(appID, manifest.Uses)
	if manifest.Components.API != nil {
		draft.Defaults = resourcesFor(manifest, subapp_req.ResourcesRequest{})
	}
	if s.opts.Domain == "" || (manifest.Components.API != nil && s.opts.DeployerSocket == "") {
		draft.RuntimeIssue = subapp_domain.ErrComponentsPending.Error()
	}
	if latest, err := s.repo.SubApp.LatestConfig(ctx, appID); err == nil {
		view, err := configView(latest, liveConfig)
		if err != nil {
			return draft, err
		}
		draft.Base = &view
	} else if !errors.Is(err, subapp_domain.ErrNotFound) {
		return draft, err
	}
	return draft, nil
}

// liveReleaseID returns the release of the app's live deployment, or 0.
func (s *Service) liveReleaseID(ctx context.Context, app repository.SubApp) (int64, error) {
	if app.CurrentDeploymentID == nil {
		return 0, nil
	}
	live, err := s.repo.SubApp.Deployment(ctx, app.ID, *app.CurrentDeploymentID)
	return live.ReleaseID, err
}

func (s *Service) releaseView(ctx context.Context, record repository.SubAppRelease) (subapp_resp.ReleaseResponse, error) {
	app, err := s.repo.SubApp.App(ctx, record.AppID)
	if err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
	liveRelease, err := s.liveReleaseID(ctx, app)
	if err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
	return releaseView(record, liveRelease)
}

// releaseView shows only operations that participate in scope authorization.
func releaseView(record repository.SubAppRelease, liveRelease int64) (subapp_resp.ReleaseResponse, error) {
	manifest, err := subapp_domain.ParseManifest(record.Manifest)
	if len(manifest.Scopes) == 0 {
		manifest.Actions = nil
	}
	return subapp_resp.ReleaseResponse{
		Version: record.Version, Provenance: record.Provenance, ID: record.ID, Number: record.Number, Digest: record.Digest, SizeBytes: record.SizeBytes, FileCount: record.FileCount,
		Manifest: manifest, WebDigest: record.WebDigest, ImagePin: record.ImagePin, Source: record.Source, Live: record.ID == liveRelease, CreatedAt: record.CreatedAt,
	}, err
}
