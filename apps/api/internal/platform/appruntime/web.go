package appruntime

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// VerifyWeb re-reads the immutable staged web root before a node accepts the release. Reject links and
// special files even when their targets appear to contain bytes matching the original upload.
func VerifyWeb(ctx context.Context, dir string, components subapp_domain.Components, expected string) error {
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !info.IsDir() || components.Web == nil {
		return errors.New("需要普通目录作为 web 组件根")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	files := map[string]string{}
	var total int64
	if err := fs.WalkDir(root.FS(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("静态根中包含链接或特殊文件 %q", name)
		}
		if len(files) >= subapp_domain.MaxReleaseFiles {
			return subapp_domain.ErrArchiveTooLarge
		}
		f, err := root.Open(name)
		if err != nil {
			return err
		}
		hash := sha256.New()
		size, err := io.Copy(hash, io.LimitReader(f, subapp_domain.MaxFileBytes+1))
		closeErr := f.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		total += size
		if size > subapp_domain.MaxFileBytes || total > subapp_domain.MaxReleaseBytes {
			return subapp_domain.ErrArchiveTooLarge
		}
		files[name] = fmt.Sprintf("%x", hash.Sum(nil))
		return nil
	}); err != nil {
		return err
	}
	digest, err := components.WebDigest(files)
	if err != nil {
		return err
	}
	if digest != expected {
		return errors.New("节点静态文件与发布摘要不一致")
	}
	return nil
}
