package subapp

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"

	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// dataDirectory keeps the existing mount until the first successful upgrade of a legacy SQLite app.
func dataDirectory(appID, generation int64) string {
	if generation == 0 {
		return path.Join("data", fmt.Sprint(appID))
	}
	return path.Join("volumes", fmt.Sprint(appID), fmt.Sprint(generation))
}

// stageData stops the sole writer under the exclusive request gate, then copies the entire offline
// directory including journals and WAL. The live pointer stays unchanged until the route commits.
func (s *Service) stageData(ctx context.Context, live *repository.SubAppLive) error {
	app := &live.App
	if app.CurrentDeploymentID != nil {
		if err := s.stopDeployment(ctx, app.ID, *app.CurrentDeploymentID); err != nil {
			return err
		}
	}
	dest := filepath.Join(s.opts.Root, dataDirectory(app.ID, live.Deployment.ID))
	if err := os.MkdirAll(filepath.Dir(dest), 0o770); err != nil {
		return err
	}
	// Never reuse a previous candidate's partial copy.
	if err := os.Mkdir(dest, 0o770); err != nil {
		return err
	}
	if app.DataDeploymentID != nil {
		src := filepath.Join(s.opts.Root, dataDirectory(app.ID, *app.DataDeploymentID))
		// Application-owned symlinks and special files must not be followed or cloned by the API.
		if err := filepath.WalkDir(src, func(_ string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if !d.IsDir() && !d.Type().IsRegular() {
				return fmt.Errorf("数据目录含有不支持的文件类型")
			}
			return ctx.Err()
		}); err != nil {
			return err
		}
		if err := os.CopyFS(dest, os.DirFS(src)); err != nil {
			return err
		}
	}
	app.DataDeploymentID = &live.Deployment.ID
	return nil
}
