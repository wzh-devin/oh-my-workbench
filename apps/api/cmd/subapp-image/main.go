// Command subapp-image prepares one approved release on a Docker node. It runs outside the API,
// with the operator's Docker context. Input is a release object from the authenticated management API.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"

	"github.com/google/go-containerregistry/pkg/v1/types"
	strict_json "sigs.k8s.io/json"

	"github.com/devin/oh-my-workbench/api/internal/config"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
)

// main either recovers an interrupted trial by private network ID or verifies one release.
func main() {
	cleanup := flag.String("cleanup-trial", "", "remove an abandoned trial by full private network ID after its worker has stopped")
	offline := flag.Bool("offline", false, "verify the local cache without contacting a registry")
	webRoot := flag.String("web-root", "", "local directory corresponding to components.web.root")
	var trial trialOptions
	flag.StringVar(&trial.network, "trial-network", "", "run a disposable candidate behind this dedicated internal Docker network")
	flag.StringVar(&trial.link, "trial-link", "", "local immutable image ID of the trusted subapp-link")
	flag.StringVar(&trial.postgres, "trial-postgres", "", "full container ID of the approved test PostgreSQL server on the trial network")
	flag.Parse()
	interrupt, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(interrupt, 10*time.Minute)
	defer cancel()
	var err error
	if *cleanup != "" {
		if flag.NFlag() != 1 || flag.NArg() != 0 {
			err = errors.New("-cleanup-trial 必须单独使用")
		} else {
			err = recoverTrial(ctx, *cleanup)
		}
	} else {
		err = prepare(ctx, *offline, *webRoot, trial)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// prepare validates the release before invoking Docker. A failed pull or inspection never falls back to a tag.
func prepare(ctx context.Context, offline bool, webRoot string, trial trialOptions) error {
	const maxRelease = 4 << 20
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, maxRelease+1))
	if err != nil {
		return err
	}
	if len(raw) > maxRelease {
		return errors.New("版本记录过大")
	}
	var release subapp_resp.ReleaseResponse
	issues, err := strict_json.UnmarshalStrict(raw, &release)
	if err != nil {
		return err
	}
	if len(issues) > 0 {
		return issues[0]
	}
	if err := release.Manifest.Normalize(); err != nil {
		return err
	}
	if release.Manifest.SchemaVersion != subapp_domain.SchemaV2 {
		return errors.New("需要 v2 版本记录")
	}
	// Only accept a complete, internally consistent record. Authenticity comes from the operator's release source.
	manifest, err := json.Marshal(release.Manifest)
	if err != nil {
		return err
	}
	if release.Digest != subapp_domain.ComponentDigest(manifest, release.WebDigest, release.ImagePin) {
		return errors.New("版本摘要与组件不一致")
	}
	components := release.Manifest.Components
	if components.Web == nil && (webRoot != "" || release.WebDigest != "") {
		return errors.New("纯服务版本不应包含静态组件")
	}
	if components.Web != nil {
		if webRoot != "" {
			if err := appruntime.VerifyWeb(ctx, webRoot, *components, release.WebDigest); err != nil {
				return err
			}
		} else if components.API == nil || trial != (trialOptions{}) {
			return errors.New("静态核验和组合演练需要 -web-root")
		}
		if components.API == nil {
			if trial != (trialOptions{}) || release.ImagePin != (subapp_domain.ImagePin{}) {
				return errors.New("纯静态版本不应配置容器")
			}
			fmt.Println(release.WebDigest)
			return nil
		}
	}
	registry := appruntime.Registry{Repositories: config.ImageRepositories()}
	ref, err := registry.PinnedReference(release.Manifest.Components.API.Image, release.ImagePin)
	if err != nil {
		return err
	}
	if !offline {
		pull := exec.CommandContext(ctx, "docker", "image", "pull", "--platform", release.Platform, ref)
		pull.Stdout, pull.Stderr = os.Stderr, os.Stderr
		if err := pull.Run(); err != nil {
			return fmt.Errorf("按摘要拉取镜像失败: %w", err)
		}
	}
	// Inspect the exact digest on the destination daemon. An index alone cannot prove which platform was cached.
	inspect := exec.CommandContext(ctx, "docker", "image", "inspect", "--format", "{{json .}}", ref)
	inspect.Stderr = os.Stderr
	raw, err = inspect.Output()
	if err != nil {
		return fmt.Errorf("无法检查本地镜像: %w", err)
	}
	var local struct {
		OS, Architecture string
		Config           struct{ Volumes map[string]json.RawMessage }
		Descriptor       struct {
			Digest    string
			MediaType types.MediaType
		}
	}
	if err := json.Unmarshal(raw, &local); err != nil {
		return err
	}
	if !local.Descriptor.MediaType.IsImage() || local.Descriptor.Digest != release.ImageDigest || local.OS+"/"+local.Architecture != release.Platform {
		return errors.New("本地镜像缺少单平台清单或与发布摘要、平台不一致")
	}
	if trial != (trialOptions{}) {
		// Docker creates writable anonymous mounts for VOLUME even with a read-only root.
		if len(local.Config.Volumes) != 0 {
			return errors.New("隔离候选禁止镜像自带的数据卷")
		}
		if err := trial.run(ctx, ref, release.Manifest); err != nil {
			return err
		}
	}
	fmt.Println(ref)
	return nil
}
