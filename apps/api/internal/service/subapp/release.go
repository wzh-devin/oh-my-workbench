package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Upload stores a release package. Uploading content identical to an existing release returns that release.
func (s *Service) Upload(ctx context.Context, userID, appID int64, data []byte) (subapp_resp.ReleaseResponse, error) {
	if _, err := s.repo.SubApp.App(ctx, appID); err != nil {
		return subapp_resp.ReleaseResponse{}, err
	}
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
	label := unpacked.manifest.Runtime
	if c := unpacked.manifest.Components; c != nil {
		label = "web"
		if c.API != nil {
			pin, err = s.opts.Registry.Resolve(ctx, c.API.Image)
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
	}
	record := repository.SubAppRelease{
		ID: idgen.Next(), AppID: appID, Digest: unpacked.digest, SizeBytes: unpacked.sizeBytes, FileCount: unpacked.fileCount,
		Manifest: manifest, WebDigest: unpacked.webDigest, ImagePin: pin, Source: subapp_domain.SourceUpload, CreatedBy: userID, CreatedAt: time.Now(),
	}
	err = s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		if _, err := tx.SubApp.LockApp(ctx, appID); err != nil {
			return err
		}
		// The same application lock serializes the digest check, directory publication and release numbering.
		existing, lookupErr := tx.SubApp.ReleaseByDigest(ctx, appID, record.Digest)
		if lookupErr == nil {
			record = existing
			return nil
		}
		if !errors.Is(lookupErr, subapp_domain.ErrNotFound) {
			return lookupErr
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
		message := fmt.Sprintf("上传 release r%d（%s，%d 个文件）", record.Number, label, unpacked.fileCount)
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
	liveRelease, err := s.liveReleaseID(ctx, app)
	if err != nil {
		return subapp_resp.DeployDraftResponse{}, err
	}
	draft := subapp_resp.DeployDraftResponse{}
	if draft.Release, err = releaseView(record, liveRelease); err != nil {
		return draft, err
	}
	if draft.Release.Manifest.Components != nil {
		draft.RuntimeIssue = subapp_domain.ErrComponentsPending.Error()
	} else if draft.Release.Manifest.Runtime == subapp_domain.RuntimeDeno {
		draft.RuntimeIssue = s.RuntimeIssue()
	}
	if latest, err := s.repo.SubApp.LatestConfig(ctx, appID); err == nil {
		view, err := configView(latest, 0)
		if err != nil {
			return draft, err
		}
		draft.Base = &view
	} else if !errors.Is(err, subapp_domain.ErrNotFound) {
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

// releaseView exposes immutable component pins alongside the original manifest.
func releaseView(record repository.SubAppRelease, liveRelease int64) (subapp_resp.ReleaseResponse, error) {
	manifest, err := decodeManifest(record.Manifest)
	return subapp_resp.ReleaseResponse{
		ID: record.ID, Number: record.Number, Digest: record.Digest, SizeBytes: record.SizeBytes, FileCount: record.FileCount,
		Manifest: manifest, WebDigest: record.WebDigest, ImagePin: record.ImagePin, Source: record.Source, Live: record.ID == liveRelease, CreatedAt: record.CreatedAt,
	}, err
}
