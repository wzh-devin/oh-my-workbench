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
	"maps"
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

// extractRelease unpacks a .zip or .tar.gz into a new directory under staging, refusing links,
// absolute or escaping paths, and anything over the limits. A single top-level folder is stripped,
// so archives made by zipping a project folder work too. The digest covers every path and its content.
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
	if err := stripSingleRoot(dir, files); err != nil {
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
	if c := result.manifest.Components; c != nil {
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
	if result.manifest.Runtime == subapp_domain.RuntimeStatic {
		if _, ok := files[result.manifest.Entry]; !ok {
			return fail(fmt.Errorf("%w：找不到入口文件 %s", subapp_domain.ErrManifestInvalid, result.manifest.Entry))
		}
	}
	// Legacy releases include manifest.json and the original archive-relative file names.
	result.digest = subapp_domain.FileDigest(files)
	return result, nil
}

// cleanEntry normalizes an archive path; directories return "" and unsafe paths return false.
func cleanEntry(name string) (string, bool) {
	name = strings.ReplaceAll(name, "\\", "/")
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

// stripSingleRoot moves the contents of a lone top-level folder up when manifest.json sits inside it.
func stripSingleRoot(dir string, files map[string]string) error {
	if _, ok := files["manifest.json"]; ok {
		return nil
	}
	root := ""
	for name := range files {
		first, _, found := strings.Cut(name, "/")
		if !found || (root != "" && first != root) {
			return nil
		}
		root = first
	}
	if _, ok := files[root+"/manifest.json"]; !ok {
		return nil
	}
	inner := filepath.Join(dir, root)
	entries, err := os.ReadDir(inner)
	if err != nil {
		return err
	}
	// Keep the wrapper out of the way when a package and its static root share a name.
	temp, err := os.MkdirTemp(dir, ".wrapper-")
	if err != nil {
		return err
	}
	if err := os.Rename(inner, filepath.Join(temp, "contents")); err != nil {
		return err
	}
	for _, entry := range entries {
		if err := os.Rename(filepath.Join(temp, "contents", entry.Name()), filepath.Join(dir, entry.Name())); err != nil {
			return err
		}
	}
	if err := os.RemoveAll(temp); err != nil {
		return err
	}
	stripped := make(map[string]string, len(files))
	for name, sum := range files {
		stripped[strings.TrimPrefix(name, root+"/")] = sum
	}
	clear(files)
	maps.Copy(files, stripped)
	return nil
}
