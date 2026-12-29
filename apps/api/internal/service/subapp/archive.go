package subapp

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// extracted is a release unpacked into a staging directory.
type extracted struct {
	dir       string
	digest    string
	webDigest string
	sizeBytes int64
	fileCount int
	manifest  subapp_domain.Manifest
}

// extractRelease unpacks a .zip or .tar.gz into a new directory under staging, refusing environment files, links,
// absolute or escaping paths, and anything over the limits. The manifest belongs at the archive root.
func extractRelease(staging string, data []byte) (extracted, error) {
	dir, err := os.MkdirTemp(staging, "release-")
	if err != nil {
		return extracted{}, err
	}
	result := extracted{dir: dir}
	fail := func(err error) (extracted, error) {
		_ = os.RemoveAll(dir)
		return extracted{}, err
	}
	files := map[string]string{}
	write := func(name string, r io.Reader) error {
		clean, ok := cleanEntry(name)
		if !ok {
			return fmt.Errorf("%w：非法路径 %q", subapp_domain.ErrArchiveInvalid, name)
		}
		if clean == "" {
			return nil
		}
		// Check every directory before copying bytes, including nested static web assets.
		for _, part := range strings.Split(clean, "/") {
			base := strings.ToLower(part)
			if base == ".env" || strings.HasPrefix(base, ".env.") {
				return fmt.Errorf("%w：制品中不能包含 .env 文件，请在部署配置中单独导入", subapp_domain.ErrArchiveInvalid)
			}
		}
		result.fileCount++
		if result.fileCount > subapp_domain.MaxReleaseFiles {
			return subapp_domain.ErrArchiveTooLarge
		}
		target := filepath.Join(dir, filepath.FromSlash(clean))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err != nil {
			return fmt.Errorf("%w：重复的文件 %q", subapp_domain.ErrArchiveInvalid, clean)
		}
		hash := sha256.New()
		n, err := io.Copy(io.MultiWriter(out, hash), io.LimitReader(r, subapp_domain.MaxFileBytes+1))
		closeErr := out.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		result.sizeBytes += n
		if n > subapp_domain.MaxFileBytes || result.sizeBytes > subapp_domain.MaxReleaseBytes {
			return subapp_domain.ErrArchiveTooLarge
		}
		files[clean] = hex.EncodeToString(hash.Sum(nil))
		return nil
	}
	switch {
	case bytes.HasPrefix(data, []byte("PK\x03\x04")):
		err = readZip(data, write)
	case bytes.HasPrefix(data, []byte{0x1f, 0x8b}):
		err = readTarGz(data, write)
	default:
		err = subapp_domain.ErrArchiveInvalid
	}
	if err != nil {
		return fail(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return fail(subapp_domain.ErrManifestMissing)
	}
	result.manifest, err = subapp_domain.ParseManifest(raw)
	if err != nil {
		return fail(err)
	}
	c := result.manifest.Components
	// Only files in the declared static tree belong to a component package. A server arrives solely by image.
	delete(files, "manifest.json")
	if c.Web == nil {
		if len(files) > 0 {
			return fail(fmt.Errorf("%w：纯服务包只能包含 manifest.json", subapp_domain.ErrManifestInvalid))
		}
		return result, nil
	}
	prefix := c.Web.Root + "/"
	web := make(map[string]string, len(files))
	for name, hash := range files {
		relative, ok := strings.CutPrefix(name, prefix)
		if !ok {
			return fail(fmt.Errorf("%w：文件 %q 不属于公开静态资源", subapp_domain.ErrManifestInvalid, name))
		}
		web[relative] = hash
	}
	result.webDigest, err = c.WebDigest(web)
	if err != nil {
		return fail(err)
	}
	return result, nil
}

// cleanEntry normalizes an archive path; directories return "" and unsafe paths return false.
func cleanEntry(name string) (string, bool) {
	if strings.Contains(name, "\\") || path.Clean(strings.TrimSuffix(name, "/")) != strings.TrimSuffix(name, "/") {
		return "", false
	}
	if strings.HasSuffix(name, "/") {
		return "", true
	}
	if strings.HasPrefix(name, "/") || strings.Contains(name, "\x00") {
		return "", false
	}
	clean := path.Clean(name)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", false
	}
	base := path.Base(clean)
	// macOS archive metadata is not part of the app.
	if strings.HasPrefix(clean, "__MACOSX/") || base == ".DS_Store" {
		return "", true
	}
	return clean, true
}

func readZip(data []byte, write func(string, io.Reader) error) error {
	reader, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return subapp_domain.ErrArchiveInvalid
	}
	for _, file := range reader.File {
		mode := file.Mode()
		if mode&os.ModeSymlink != 0 || (!mode.IsRegular() && !mode.IsDir()) {
			return fmt.Errorf("%w：不支持链接或特殊文件 %q", subapp_domain.ErrArchiveInvalid, file.Name)
		}
		if mode.IsDir() {
			continue
		}
		rc, err := file.Open()
		if err != nil {
			return subapp_domain.ErrArchiveInvalid
		}
		err = write(file.Name, rc)
		_ = rc.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func readTarGz(data []byte, write func(string, io.Reader) error) error {
	gz, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return subapp_domain.ErrArchiveInvalid
	}
	defer gz.Close()
	reader := tar.NewReader(gz)
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return subapp_domain.ErrArchiveInvalid
		}
		switch header.Typeflag {
		case tar.TypeDir, tar.TypeXGlobalHeader:
			continue
		case tar.TypeReg:
			if err := write(header.Name, reader); err != nil {
				return err
			}
		default:
			return fmt.Errorf("%w：不支持链接或特殊文件 %q", subapp_domain.ErrArchiveInvalid, header.Name)
		}
	}
}
