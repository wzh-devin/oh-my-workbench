package main

import (
	"archive/tar"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
)

// Agent home layout. Only these direct children exist; each has one owner and one lifecycle.
const (
	homeSkillsDir     = "skills"
	homePluginsDir    = "plugins"
	homeWorkspacesDir = "workspaces"
	homeRevisionsDir  = "state/skill-revisions"
	homeJobsDir       = "state/jobs"
	homeStagingDir    = "cache/staging"
)

// Package limits apply to every tree the home accepts: uploads, snapshots and forks.
const (
	maxTreeBytes     int64 = 32 << 20
	maxTreeFiles           = 2000
	maxTreeDepth           = 32
	maxTreeFileBytes int64 = 8 << 20
	maxHomeReadBytes int64 = 2 << 20
)

var (
	errTreeLimit   = errors.New("package exceeds size, file count or depth limits")
	errTreeEntry   = errors.New("package contains a link, special file or invalid path")
	errTreeExists  = errors.New("target already exists with different content")
	errInvalidRoot = errors.New("invalid agent home path")
	homeName       = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$`)
	stagingID      = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
	revisionRoot   = regexp.MustCompile(`^state/skill-revisions/[0-9a-f]{64}$`)
)

// TreeFile is one regular file of an immutable tree.
type TreeFile struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// Tree reports a directory's content identity. Digest covers paths and file bytes only.
type Tree struct {
	Root   string     `json:"root"`
	Digest string     `json:"digest"`
	Files  []TreeFile `json:"files"`
}

// homeServer owns the agent home. It never executes package content.
type homeServer struct {
	*storageServer
	home  *os.Root
	token string
}

// registerHomeRoutes mounts the home API behind its own credential. Workspace tokens never reach it.
func (h *homeServer) registerHomeRoutes(r *gin.Engine) {
	g := r.Group("/home", h.requireHomeAuth())
	g.GET("/skills", h.handleListSkills)
	g.DELETE("/skills/:name", h.handleDeleteSkill)
	g.POST("/skills/:name/fork", h.handleForkSkill)
	g.POST("/snapshots", h.handleSnapshot)
	g.PUT("/staging/:id", h.handleStage)
	g.POST("/staging/:id/publish", h.handlePublish)
	g.DELETE("/staging/:id", h.handleDropStaging)
	g.GET("/trees", h.handleDescribeTree)
	g.DELETE("/trees", h.handleDeleteTree)
	g.GET("/trees/file", h.handleReadTreeFile)
}

// requireHomeAuth checks the home credential in constant time.
func (h *homeServer) requireHomeAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		value, ok := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
		if !ok || subtle.ConstantTimeCompare([]byte(value), []byte(h.token)) != 1 {
			respondStorageFailure(c, http.StatusUnauthorized, "invalid or missing bearer token")
			return
		}
		c.Next()
	}
}

// prepareHome creates the fixed layout below an existing home directory.
func prepareHome(home string) (*os.Root, error) {
	if err := os.MkdirAll(home, 0o750); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(home)
	if err != nil {
		return nil, err
	}
	for _, dir := range []string{homeSkillsDir, homePluginsDir, homeWorkspacesDir, homeRevisionsDir, homeJobsDir, homeStagingDir} {
		if err := root.MkdirAll(dir, 0o750); err != nil {
			root.Close()
			return nil, err
		}
	}
	return root, nil
}

// treeRoot accepts only the immutable trees the API may read: published plugin versions and skill revisions.
func treeRoot(rel string) (string, error) {
	if revisionRoot.MatchString(rel) {
		return rel, nil
	}
	parts := strings.Split(rel, "/")
	if len(parts) == 4 && parts[0] == homePluginsDir && homeName.MatchString(parts[1]) && homeName.MatchString(parts[2]) && validVersionDir(parts[3]) {
		return rel, nil
	}
	return "", errInvalidRoot
}

// validVersionDir matches "<semver-ish>+<8 hex>", the directory name of one published release.
func validVersionDir(name string) bool {
	version, digest, ok := strings.Cut(name, "+")
	return ok && len(digest) == 8 && strings.Trim(digest, "0123456789abcdef") == "" && homeName.MatchString(strings.ToLower(version))
}

// describe walks a tree, rejecting anything but regular files and directories, and computes its digest.
func describe(root *os.Root, dir string) (Tree, error) {
	tree := Tree{Root: dir}
	var total int64
	err := fs.WalkDir(root.FS(), dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel := strings.TrimPrefix(strings.TrimPrefix(name, dir), "/")
		if rel != "" && strings.Count(rel, "/") >= maxTreeDepth {
			return errTreeLimit
		}
		if entry.IsDir() {
			return nil
		}
		if !entry.Type().IsRegular() || !utf8.ValidString(rel) {
			return errTreeEntry
		}
		file, err := root.Open(name)
		if err != nil {
			return err
		}
		defer file.Close()
		hash := sha256.New()
		size, err := io.Copy(hash, io.LimitReader(file, maxTreeFileBytes+1))
		if err != nil {
			return err
		}
		total += size
		if size > maxTreeFileBytes || total > maxTreeBytes || len(tree.Files) >= maxTreeFiles {
			return errTreeLimit
		}
		tree.Files = append(tree.Files, TreeFile{Path: rel, Size: size, SHA256: hex.EncodeToString(hash.Sum(nil))})
		return nil
	})
	if err != nil {
		return Tree{}, err
	}
	tree.Digest = treeDigest(tree.Files)
	return tree, nil
}

// treeDigest implements the OMW v1 content digest: files sorted by UTF-8 path bytes, each contributing
// "path, one zero byte, raw 32-byte SHA-256 of the content", hashed again. Timestamps and modes are ignored.
func treeDigest(files []TreeFile) string {
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	hash := sha256.New()
	for _, file := range files {
		sum, _ := hex.DecodeString(file.SHA256)
		hash.Write([]byte(file.Path))
		hash.Write([]byte{0})
		hash.Write(sum)
	}
	return hex.EncodeToString(hash.Sum(nil))
}

// cleanTarPath validates one archive member path relative to the package root.
func cleanTarPath(name string) (string, error) {
	name = strings.TrimPrefix(name, "./")
	clean := path.Clean(name)
	if name == "" || clean != strings.TrimSuffix(name, "/") || clean == "." || strings.HasPrefix(clean, "../") || clean == ".." ||
		path.IsAbs(clean) || strings.ContainsAny(clean, "\\\x00") || !utf8.ValidString(clean) {
		return "", errTreeEntry
	}
	return clean, nil
}

// extractTar writes a tar stream into an empty staging directory, enforcing the tree limits while streaming.
func extractTar(root *os.Root, dir string, input io.Reader) error {
	reader := tar.NewReader(io.LimitReader(input, maxTreeBytes*2))
	seen := map[string]bool{}
	var total int64
	var count int
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return errTreeEntry
		}
		name, err := cleanTarPath(header.Name)
		if err != nil {
			return err
		}
		// Case-insensitive collisions break on common file systems, so they are rejected everywhere.
		key := strings.ToLower(name)
		if seen[key] || strings.Count(name, "/") >= maxTreeDepth {
			return errTreeEntry
		}
		seen[key] = true
		target := path.Join(dir, name)
		switch header.Typeflag {
		case tar.TypeDir:
			if err := root.MkdirAll(target, 0o750); err != nil {
				return err
			}
		case tar.TypeReg:
			count++
			total += header.Size
			if count > maxTreeFiles || header.Size > maxTreeFileBytes || total > maxTreeBytes {
				return errTreeLimit
			}
			if err := root.MkdirAll(path.Dir(target), 0o750); err != nil {
				return err
			}
			file, err := root.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(file, io.LimitReader(reader, header.Size))
			if closeErr := file.Close(); copyErr == nil {
				copyErr = closeErr
			}
			if copyErr != nil {
				return copyErr
			}
		default:
			return errTreeEntry
		}
	}
}

// copyTree copies a validated tree into a new directory created exclusively.
func copyTree(root *os.Root, from string, files []TreeFile, to string) error {
	if err := root.Mkdir(to, 0o750); err != nil {
		return err
	}
	for _, file := range files {
		target := path.Join(to, file.Path)
		if err := root.MkdirAll(path.Dir(target), 0o750); err != nil {
			return err
		}
		src, err := root.Open(path.Join(from, file.Path))
		if err != nil {
			return err
		}
		dst, err := root.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640)
		if err != nil {
			src.Close()
			return err
		}
		_, copyErr := io.Copy(dst, io.LimitReader(src, file.Size+1))
		src.Close()
		if closeErr := dst.Close(); copyErr == nil {
			copyErr = closeErr
		}
		if copyErr != nil {
			return copyErr
		}
	}
	return nil
}

// freeze marks a published tree read-only so host editors see that it is managed content.
func freeze(root *os.Root, dir string) error {
	var dirs []string
	err := fs.WalkDir(root.FS(), dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			dirs = append(dirs, name)
			return nil
		}
		return root.Chmod(name, 0o440)
	})
	// Directories last and deepest first, so the walk itself never loses access.
	for i := len(dirs) - 1; err == nil && i >= 0; i-- {
		err = root.Chmod(dirs[i], 0o550)
	}
	return err
}

// removeTree restores write access to directories before removing a frozen tree.
func removeTree(root *os.Root, dir string) error {
	_ = fs.WalkDir(root.FS(), dir, func(name string, entry fs.DirEntry, err error) error {
		if err == nil && entry.IsDir() {
			_ = root.Chmod(name, 0o750)
		}
		return nil
	})
	return root.RemoveAll(dir)
}

// handleListSkills lists user skill directories that contain a SKILL.md file.
func (h *homeServer) handleListSkills(c *gin.Context) {
	entries, err := fs.ReadDir(h.home.FS(), homeSkillsDir)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	names := []string{}
	for _, entry := range entries {
		if !entry.IsDir() || !homeName.MatchString(entry.Name()) {
			continue
		}
		if info, err := h.home.Lstat(path.Join(homeSkillsDir, entry.Name(), "SKILL.md")); err == nil && info.Mode().IsRegular() {
			names = append(names, entry.Name())
		}
	}
	respondStorageSuccess(c, gin.H{"names": names})
}

// handleDeleteSkill removes one user skill directory. The API calls it only on an explicit user request.
func (h *homeServer) handleDeleteSkill(c *gin.Context) {
	name := c.Param("name")
	if !homeName.MatchString(name) {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	h.mutationMu.Lock()
	defer h.mutationMu.Unlock()
	if err := h.home.RemoveAll(path.Join(homeSkillsDir, name)); err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"ok": true})
}

// handleForkSkill copies an immutable tree into a new, editable user skill directory.
func (h *homeServer) handleForkSkill(c *gin.Context) {
	var body struct {
		From string `json:"from" binding:"required"`
		Dir  string `json:"dir"`
	}
	name := c.Param("name")
	if c.ShouldBindJSON(&body) != nil || !homeName.MatchString(name) {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	from, err := treeRoot(body.From)
	if err == nil && body.Dir != "" {
		var dir string
		if dir, err = cleanTarPath(body.Dir); err == nil {
			from = path.Join(from, dir)
		}
	}
	if err != nil {
		respondStorageFailure(c, http.StatusBadRequest, err.Error())
		return
	}
	h.mutationMu.Lock()
	defer h.mutationMu.Unlock()
	tree, err := describe(h.home, from)
	if err == nil {
		target := path.Join(homeSkillsDir, name)
		if err = copyTree(h.home, from, tree.Files, target); errors.Is(err, fs.ErrExist) {
			err = errTreeExists
		} else if err != nil {
			_ = h.home.RemoveAll(target)
		}
	}
	if err != nil {
		abortHomeError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"ok": true})
}

// handleSnapshot freezes the current content of a user skill as a content-addressed revision.
func (h *homeServer) handleSnapshot(c *gin.Context) {
	var body struct {
		Skill string `json:"skill" binding:"required"`
	}
	if c.ShouldBindJSON(&body) != nil || !homeName.MatchString(body.Skill) {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	h.mutationMu.Lock()
	defer h.mutationMu.Unlock()
	source := path.Join(homeSkillsDir, body.Skill)
	tree, err := describe(h.home, source)
	if err != nil {
		abortHomeError(c, err)
		return
	}
	target := path.Join(homeRevisionsDir, tree.Digest)
	if _, statErr := h.home.Stat(target); errors.Is(statErr, fs.ErrNotExist) {
		staging := path.Join(homeStagingDir, "rev-"+tree.Digest[:16])
		_ = removeTree(h.home, staging)
		if err = copyTree(h.home, source, tree.Files, staging); err == nil {
			// The editable source may change while copying, so the copy is verified before publishing.
			var copied Tree
			if copied, err = describe(h.home, staging); err == nil && copied.Digest != tree.Digest {
				err = errTreeExists
			}
		}
		if err == nil {
			err = h.home.Rename(staging, target)
		}
		if err == nil {
			err = freeze(h.home, target)
		}
		if err != nil {
			_ = removeTree(h.home, staging)
			abortHomeError(c, err)
			return
		}
	}
	tree.Root = target
	respondStorageSuccess(c, tree)
}

// handleStage extracts an uploaded tar package into a fresh staging directory and reports its digest.
func (h *homeServer) handleStage(c *gin.Context) {
	id := c.Param("id")
	if !stagingID.MatchString(id) {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	dir := path.Join(homeStagingDir, id)
	h.mutationMu.Lock()
	defer h.mutationMu.Unlock()
	if err := h.home.Mkdir(dir, 0o750); err != nil {
		abortHomeError(c, err)
		return
	}
	err := extractTar(h.home, dir, c.Request.Body)
	var tree Tree
	if err == nil {
		tree, err = describe(h.home, dir)
	}
	if err != nil {
		_ = removeTree(h.home, dir)
		abortHomeError(c, err)
		return
	}
	respondStorageSuccess(c, tree)
}

// handlePublish moves a staged package to its immutable plugin directory. Publishing the same content twice is a no-op.
func (h *homeServer) handlePublish(c *gin.Context) {
	var body struct {
		Target string `json:"target" binding:"required"`
		Digest string `json:"digest" binding:"required,len=64"`
	}
	id := c.Param("id")
	if c.ShouldBindJSON(&body) != nil || !stagingID.MatchString(id) {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	target, err := treeRoot(body.Target)
	if err != nil || !strings.HasPrefix(target, homePluginsDir+"/") || !strings.HasSuffix(target, "+"+body.Digest[:8]) {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	dir := path.Join(homeStagingDir, id)
	h.mutationMu.Lock()
	defer h.mutationMu.Unlock()
	staged, err := describe(h.home, dir)
	if err == nil && staged.Digest != body.Digest {
		err = errTreeExists
	}
	if err == nil {
		if existing, statErr := describe(h.home, target); statErr == nil {
			if existing.Digest != body.Digest {
				err = errTreeExists
			} else {
				err = removeTree(h.home, dir)
			}
		} else if errors.Is(statErr, fs.ErrNotExist) {
			if err = h.home.MkdirAll(path.Dir(target), 0o750); err == nil {
				if err = h.home.Rename(dir, target); err == nil {
					err = freeze(h.home, target)
				}
			}
		} else {
			err = statErr
		}
	}
	if err != nil {
		abortHomeError(c, err)
		return
	}
	staged.Root = target
	respondStorageSuccess(c, staged)
}

// handleDropStaging discards an unpublished staging directory.
func (h *homeServer) handleDropStaging(c *gin.Context) {
	id := c.Param("id")
	if !stagingID.MatchString(id) {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	h.mutationMu.Lock()
	defer h.mutationMu.Unlock()
	if err := removeTree(h.home, path.Join(homeStagingDir, id)); err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"ok": true})
}

// handleDescribeTree recomputes the file list and digest of an immutable tree.
func (h *homeServer) handleDescribeTree(c *gin.Context) {
	root, err := treeRoot(c.Query("root"))
	if err != nil {
		respondStorageFailure(c, http.StatusBadRequest, err.Error())
		return
	}
	tree, err := describe(h.home, root)
	if err != nil {
		abortHomeError(c, err)
		return
	}
	respondStorageSuccess(c, tree)
}

// handleDeleteTree removes an unreferenced plugin version or skill revision. The API owns the reference check.
func (h *homeServer) handleDeleteTree(c *gin.Context) {
	root, err := treeRoot(c.Query("root"))
	if err != nil {
		respondStorageFailure(c, http.StatusBadRequest, err.Error())
		return
	}
	h.mutationMu.Lock()
	defer h.mutationMu.Unlock()
	if err := removeTree(h.home, root); err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"ok": true})
}

// handleReadTreeFile streams one regular file of an immutable tree.
func (h *homeServer) handleReadTreeFile(c *gin.Context) {
	root, err := treeRoot(c.Query("root"))
	var name string
	if err == nil {
		name, err = cleanTarPath(c.Query("path"))
	}
	if err != nil {
		respondStorageFailure(c, http.StatusBadRequest, errInvalidRoot.Error())
		return
	}
	info, err := h.home.Lstat(path.Join(root, name))
	if err == nil && !info.Mode().IsRegular() {
		err = errTreeEntry
	}
	if err == nil && info.Size() > maxHomeReadBytes {
		err = ErrFileTooLarge
	}
	var data []byte
	if err == nil {
		data, err = h.home.ReadFile(path.Join(root, name))
	}
	if err != nil {
		abortHomeError(c, err)
		return
	}
	c.Data(http.StatusOK, "application/octet-stream", data)
}

// abortHomeError maps package validation failures to client errors and defers the rest to storage errors.
func abortHomeError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, errTreeLimit), errors.Is(err, ErrFileTooLarge):
		respondStorageFailure(c, http.StatusRequestEntityTooLarge, err.Error())
	case errors.Is(err, errTreeEntry), errors.Is(err, errInvalidRoot):
		respondStorageFailure(c, http.StatusBadRequest, err.Error())
	case errors.Is(err, errTreeExists), errors.Is(err, fs.ErrExist):
		respondStorageFailure(c, http.StatusConflict, errTreeExists.Error())
	default:
		abortStorageError(c, err)
	}
}

// jobsDir is the sandbox job record directory of one workspace, kept outside the project tree.
func jobsDir(home, rootKey string) string {
	return filepath.Join(home, filepath.FromSlash(homeJobsDir), rootKey)
}
