package plugin

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/net/proxy"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	"github.com/devin/oh-my-workbench/api/internal/platform/outbound"
)

// Snapshot limits mirror the storage limits, so a package that parses here also stages there.
const (
	// maxRefsBytes bounds the ref advertisement; repositories with many tags still fit comfortably.
	maxRefsBytes           = 16 << 20
	maxPackageBytes  int64 = 32 << 20
	maxPackageFiles        = 2000
	maxPackageDepth        = 32
	maxArchiveBytes  int64 = 256 << 20
	maxResponseBytes int64 = 1 << 20
)

var (
	repoPattern   = regexp.MustCompile(`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`)
	refPattern    = regexp.MustCompile(`^[A-Za-z0-9._/-]{1,200}$`)
	commitPattern = regexp.MustCompile(`^[0-9a-f]{40}$`)
)

// snapshot is a package extracted to a private temporary directory. Close removes it.
type snapshot struct {
	dir  string
	root *os.Root
}

// FS exposes the snapshot to the pure format parsers.
func (s *snapshot) FS() fs.FS { return s.root.FS() }

// Close removes the temporary directory.
func (s *snapshot) Close() {
	s.root.Close()
	_ = os.RemoveAll(s.dir)
}

// newSnapshot creates an empty private snapshot directory.
func newSnapshot() (*snapshot, error) {
	dir, err := os.MkdirTemp("", "omw-plugin-")
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, err
	}
	return &snapshot{dir: dir, root: root}, nil
}

// add writes one archive member. Paths are validated and counted against the package limits.
func (s *snapshot) add(name string, r io.Reader, size int64, count *int, total *int64) error {
	clean := path.Clean(name)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") || path.IsAbs(clean) || strings.ContainsAny(clean, "\\\x00") ||
		!utf8.ValidString(clean) || strings.Count(clean, "/") >= maxPackageDepth {
		return fmt.Errorf("%w: 非法路径 %q", plugin_domain.ErrPackageInvalid, name)
	}
	*count++
	*total += size
	if *count > maxPackageFiles || *total > maxPackageBytes {
		return plugin_domain.ErrPackageTooLarge
	}
	if err := s.root.MkdirAll(path.Dir(clean), 0o700); err != nil {
		return err
	}
	file, err := s.root.OpenFile(clean, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("%w: 重复路径 %q", plugin_domain.ErrPackageInvalid, name)
	}
	written, copyErr := io.Copy(file, io.LimitReader(r, size+1))
	if closeErr := file.Close(); copyErr == nil {
		copyErr = closeErr
	}
	if copyErr == nil && written != size {
		copyErr = fmt.Errorf("%w: 文件长度不一致", plugin_domain.ErrPackageInvalid)
	}
	return copyErr
}

// tarball packs the snapshot as an uncompressed tar for staging. Only regular files are included.
func (s *snapshot) tarball() ([]byte, error) {
	var buf bytes.Buffer
	writer := tar.NewWriter(&buf)
	err := fs.WalkDir(s.root.FS(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := s.root.ReadFile(name)
		if err != nil {
			return err
		}
		if err := writer.WriteHeader(&tar.Header{Name: name, Mode: 0o640, Size: int64(len(data)), Typeflag: tar.TypeReg, ModTime: time.Unix(0, 0)}); err != nil {
			return err
		}
		_, err = writer.Write(data)
		return err
	})
	if err == nil {
		err = writer.Close()
	}
	return buf.Bytes(), err
}

// ParseGitHubURL splits a GitHub repository or tree URL into repo, ref and subdirectory.
// A tree URL with a slash in its branch name is ambiguous; such refs must be given separately.
func ParseGitHubURL(raw string) (repo, ref, dir string, err error) {
	raw = strings.TrimSpace(raw)
	if repoPattern.MatchString(raw) {
		return raw, "", "", nil
	}
	u, parseErr := url.Parse(raw)
	if parseErr != nil || u.Scheme != "https" || !strings.EqualFold(u.Host, "github.com") || u.User != nil || u.RawQuery != "" {
		return "", "", "", plugin_domain.ErrUnsupportedHost
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) < 2 {
		return "", "", "", plugin_domain.ErrUnsupportedHost
	}
	repo = parts[0] + "/" + strings.TrimSuffix(parts[1], ".git")
	if !repoPattern.MatchString(repo) {
		return "", "", "", plugin_domain.ErrUnsupportedHost
	}
	if len(parts) >= 4 && (parts[2] == "tree" || parts[2] == "blob") {
		ref, dir = parts[3], strings.Join(parts[4:], "/")
		if parts[2] == "blob" {
			dir = path.Dir(dir)
		}
	} else if len(parts) > 2 {
		return "", "", "", plugin_domain.ErrUnsupportedHost
	}
	if dir == "." {
		dir = ""
	}
	return repo, ref, dir, nil
}

// httpClient builds the plugin outbound client: user proxy routing behind the address guard.
func (s *Service) httpClient(ctx context.Context, userID int64) (*http.Client, error) {
	return s.routes.Client(ctx, userID, outbound.Plugins, func(dialer proxy.ContextDialer) *http.Client {
		guarded := outbound.GuardedDialer{Next: dialer, Allowed: s.allowed}
		return &http.Client{
			Timeout: 2 * time.Minute,
			Transport: &http.Transport{
				DialContext: guarded.DialContext, ForceAttemptHTTP2: true, TLSHandshakeTimeout: 15 * time.Second,
				TLSClientConfig:       &tls.Config{RootCAs: s.rootCAs, MinVersion: tls.VersionTLS12},
				ResponseHeaderTimeout: 30 * time.Second, MaxIdleConnsPerHost: 4, IdleConnTimeout: 90 * time.Second,
			},
			// Redirects stay on HTTPS GitHub hosts and never carry credentials to another origin.
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				host := strings.ToLower(req.URL.Hostname())
				if len(via) >= 5 || req.URL.Scheme != "https" || (host != "github.com" && host != "codeload.github.com" && host != "api.github.com") {
					return http.ErrUseLastResponse
				}
				return nil
			},
		}
	})
}

// fetchError keeps network details out of user-facing errors while preserving the blocked-address case.
func fetchError(err error) error {
	if errors.Is(err, outbound.ErrBlockedAddress) {
		return plugin_domain.ErrBlockedAddress
	}
	if errors.Is(err, plugin_domain.ErrPackageInvalid) || errors.Is(err, plugin_domain.ErrPackageTooLarge) {
		return err
	}
	return fmt.Errorf("%w: %v", plugin_domain.ErrSourceUnreachable, err)
}

// resolveCommit turns a ref into the commit it names right now. Later steps only use the commit.
func (s *Service) resolveCommit(ctx context.Context, userID int64, repo, ref string) (string, error) {
	if commitPattern.MatchString(ref) {
		return ref, nil
	}
	if ref == "" {
		ref = "HEAD"
	}
	if !refPattern.MatchString(ref) || strings.Contains(ref, "..") {
		return "", plugin_domain.ErrInvalid
	}
	client, err := s.httpClient(ctx, userID)
	if err != nil {
		return "", err
	}
	// The Git smart-HTTP ref advertisement (what `git ls-remote` reads) is not subject to the REST API's
	// 60-requests-per-hour anonymous limit, which shared proxy exits exhaust quickly.
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://github.com/"+repo+".git/info/refs?service=git-upload-pack", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "git/2.0 (oh-my-workbench)")
	resp, err := client.Do(req)
	if err != nil {
		return "", fetchError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("%w: GitHub 返回 %d", plugin_domain.ErrSourceUnreachable, resp.StatusCode)
	}
	refs, err := advertisedRefs(io.LimitReader(resp.Body, maxRefsBytes))
	if err != nil {
		return "", fmt.Errorf("%w: %v", plugin_domain.ErrSourceUnreachable, err)
	}
	// An annotated tag advertises its peeled commit as "<tag>^{}", which wins over the tag object itself.
	for _, name := range []string{ref, "refs/heads/" + ref, "refs/tags/" + ref} {
		if commit, ok := refs[name+"^{}"]; ok {
			return commit, nil
		}
		if commit, ok := refs[name]; ok {
			return commit, nil
		}
	}
	return "", fmt.Errorf("%w: 找不到分支或标签 %s", plugin_domain.ErrSourceUnreachable, ref)
}

// advertisedRefs parses a git-upload-pack ref advertisement into ref name → object ID.
func advertisedRefs(r io.Reader) (map[string]string, error) {
	data, err := io.ReadAll(r)
	if err != nil {
		return nil, err
	}
	refs := map[string]string{}
	for len(data) >= 4 {
		size, err := strconv.ParseUint(string(data[:4]), 16, 16)
		if err != nil {
			return nil, errors.New("无效的引用列表")
		}
		// 0000 flushes a section; a length below 4 or beyond the data means a truncated or corrupt response.
		if size == 0 {
			data = data[4:]
			continue
		}
		if size < 4 || int(size) > len(data) {
			return nil, errors.New("引用列表不完整")
		}
		line := strings.TrimSuffix(string(data[4:size]), "\n")
		data = data[size:]
		line, _, _ = strings.Cut(line, "\x00")
		id, name, found := strings.Cut(line, " ")
		if found && commitPattern.MatchString(id) {
			refs[name] = id
		}
	}
	if len(refs) == 0 {
		return nil, errors.New("仓库没有可用的引用")
	}
	return refs, nil
}

// fetchGitHub downloads one commit and keeps the files below dir. Links and special files under dir reject the package.
func (s *Service) fetchGitHub(ctx context.Context, userID int64, repo, commit, dir string) (*snapshot, error) {
	archive, err := s.githubArchive(ctx, userID, repo, commit)
	if err != nil {
		return nil, err
	}
	defer archive.Close()
	gz, err := gzip.NewReader(archive)
	if err != nil {
		return nil, fetchError(err)
	}
	snap, err := newSnapshot()
	if err != nil {
		return nil, err
	}
	prefix := strings.Trim(dir, "/")
	if prefix != "" {
		prefix += "/"
	}
	reader := tar.NewReader(gz)
	count, total := 0, int64(0)
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			snap.Close()
			return nil, fetchError(err)
		}
		// GitHub archives wrap everything in one "<repo>-<commit>/" directory.
		_, name, _ := strings.Cut(header.Name, "/")
		rel, inside := strings.CutPrefix(name, prefix)
		if !inside || rel == "" || header.Typeflag == tar.TypeDir || header.Typeflag == tar.TypeXGlobalHeader {
			continue
		}
		if header.Typeflag != tar.TypeReg {
			snap.Close()
			return nil, fmt.Errorf("%w: 包内含链接或特殊文件 %q", plugin_domain.ErrPackageInvalid, rel)
		}
		if err := snap.add(rel, reader, header.Size, &count, &total); err != nil {
			snap.Close()
			return nil, err
		}
	}
	if count == 0 {
		snap.Close()
		return nil, fmt.Errorf("%w: 指定目录为空或不存在", plugin_domain.ErrPackageInvalid)
	}
	return snap, nil
}

// githubArchive opens the compressed archive of one commit, from the cache when possible. Archives small enough
// to cache are buffered and stored; larger ones stream from the response within the overall download limit.
func (s *Service) githubArchive(ctx context.Context, userID int64, repo, commit string) (io.ReadCloser, error) {
	key := strings.ToLower(repo) + "@" + commit
	if data, ok := s.archives.get(key); ok {
		return io.NopCloser(bytes.NewReader(data)), nil
	}
	client, err := s.httpClient(ctx, userID)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://codeload.github.com/"+repo+"/tar.gz/"+commit, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "oh-my-workbench")
	resp, err := client.Do(req)
	if err != nil {
		return nil, fetchError(err)
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("%w: GitHub 返回 %d", plugin_domain.ErrSourceUnreachable, resp.StatusCode)
	}
	head, err := io.ReadAll(io.LimitReader(resp.Body, maxCachedArchive+1))
	if err != nil {
		resp.Body.Close()
		return nil, fetchError(err)
	}
	if len(head) <= maxCachedArchive {
		resp.Body.Close()
		s.archives.put(key, head)
		return io.NopCloser(bytes.NewReader(head)), nil
	}
	rest := io.MultiReader(bytes.NewReader(head), resp.Body)
	return struct {
		io.Reader
		io.Closer
	}{io.LimitReader(rest, maxArchiveBytes), resp.Body}, nil
}

// unzip extracts an uploaded ZIP. A single top-level directory is treated as the package root.
func unzip(data []byte) (*snapshot, error) {
	reader, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("%w: 不是有效的 ZIP 文件", plugin_domain.ErrPackageInvalid)
	}
	top := ""
	for i, file := range reader.File {
		first, _, nested := strings.Cut(file.Name, "/")
		if !nested || (i > 0 && first != top) {
			top = ""
			break
		}
		top = first
	}
	snap, err := newSnapshot()
	if err != nil {
		return nil, err
	}
	count, total := 0, int64(0)
	for _, file := range reader.File {
		name := strings.TrimPrefix(file.Name, top+"/")
		if top == "" {
			name = file.Name
		}
		if strings.HasPrefix(name, "__MACOSX/") || path.Base(name) == ".DS_Store" || file.FileInfo().IsDir() || name == "" {
			continue
		}
		if !file.Mode().IsRegular() || file.UncompressedSize64 > uint64(maxPackageBytes) {
			snap.Close()
			return nil, fmt.Errorf("%w: ZIP 含链接、特殊文件或超大文件 %q", plugin_domain.ErrPackageInvalid, name)
		}
		r, err := file.Open()
		if err != nil {
			snap.Close()
			return nil, fmt.Errorf("%w: %v", plugin_domain.ErrPackageInvalid, err)
		}
		err = snap.add(name, r, int64(file.UncompressedSize64), &count, &total)
		r.Close()
		if err != nil {
			snap.Close()
			return nil, err
		}
	}
	return snap, nil
}
