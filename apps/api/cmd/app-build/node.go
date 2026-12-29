package main

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/google/go-containerregistry/pkg/authn"
	"github.com/google/go-containerregistry/pkg/name"
	"github.com/google/go-containerregistry/pkg/v1/remote"
)

// builder limits host operations to configured checkouts, HTTPS hosts and repository names.
type builder struct {
	projects          string
	local             bool
	ids, hosts, repos []string
	slots             chan struct{}
}

// serveBuilder binds a private node socket. Startup never touches application sources or images.
func serveBuilder(socket, projects, ids, hosts, repos string, local bool) error {
	if !filepath.IsAbs(socket) || ids == "" && !slices.Contains(strings.Split(repos, ","), subapp.WorkspaceRepository) {
		return errors.New("请配置构建套接字和允许构建的应用")
	}
	if projects != "" {
		if !filepath.IsAbs(projects) {
			return errors.New("构建节点的目录限制必须是绝对路径")
		}
		resolved, err := filepath.EvalSymlinks(projects)
		if err != nil {
			return err
		}
		projects = resolved
		local = true
	}
	if info, err := os.Lstat(socket); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return errors.New("构建套接字路径已被占用")
		}
		if conn, e := net.DialTimeout("unix", socket, time.Second); e == nil {
			conn.Close()
			return errors.New("构建进程已启动")
		}
		if err := os.Remove(socket); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return err
	}
	defer listener.Close()
	if err = os.Chmod(socket, 0600); err != nil {
		return err
	}
	node := &builder{projects: projects, local: local, ids: strings.Split(ids, ","), hosts: strings.Split(hosts, ","), repos: strings.Split(repos, ","), slots: make(chan struct{}, 2)}
	server := http.Server{Handler: node, ReadTimeout: 10 * time.Second, IdleTimeout: 10 * time.Second}
	return server.Serve(listener)
}

// ServeHTTP validates the private node request and streams progress for both build paths.
func (n *builder) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	operation := strings.TrimPrefix(r.URL.Path, "/")
	if r.Method != http.MethodPost || (operation != subapp.NodeBuildWorkspace && operation != subapp.NodeCheck && operation != subapp.NodePreview && operation != subapp.NodeBuildSource && operation != subapp.NodeValidate) {
		http.NotFound(w, r)
		return
	}
	var input subapp.NodeBuild
	if operation == subapp.NodeBuildWorkspace {
		input.Slug = r.Header.Get("X-App-Slug")
		if !slices.Contains(n.repos, subapp.WorkspaceRepository) || !subapp.SlugPattern.MatchString(input.Slug) || strings.Contains(input.Slug, "--") || subapp.ReservedSlugs[input.Slug] {
			http.Error(w, "workspace build disabled or invalid", http.StatusForbidden)
			return
		}
	} else {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10))
		dec.DisallowUnknownFields()
		if dec.Decode(&input) != nil || dec.Decode(new(any)) != io.EOF || !subapp.SlugPattern.MatchString(input.Slug) || !slices.Contains(n.ids, input.Slug) || input.Source.Validate() != nil || (operation == subapp.NodeBuildSource && !input.ValidRevision()) || (operation == subapp.NodeValidate && input.Source.Kind != subapp.SourceLocal) {
			http.Error(w, "invalid build request", http.StatusBadRequest)
			return
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Minute)
	defer cancel()
	encoder := json.NewEncoder(w)
	stream := (operation == subapp.NodeBuildSource || operation == subapp.NodeBuildWorkspace) && r.Header.Get("Accept") == subapp.NodeProgressStream
	w.Header().Set("Content-Type", "application/json")
	if stream {
		w.Header().Set("Content-Type", subapp.NodeProgressStream)
	}
	// Legacy clients expect a single result. Flush each negotiated event before starting blocking work.
	report := func(message string) {
		if !stream || ctx.Err() != nil {
			return
		}
		if encoder.Encode(subapp.NodeResult{Progress: message}) != nil || http.NewResponseController(w).Flush() != nil {
			log.Print("构建进度发送失败")
			cancel()
		}
	}
	report("已提交构建请求，等待执行")
	select {
	case n.slots <- struct{}{}:
		defer func() { <-n.slots }()
	case <-ctx.Done():
		return
	}
	// Bound concurrent archive buffers with the same slots used for Docker builds.
	if operation == subapp.NodeBuildWorkspace {
		var err error
		input.Archive, err = io.ReadAll(http.MaxBytesReader(w, r.Body, subapp.MaxWorkspaceArchive))
		if err != nil {
			http.Error(w, "invalid workspace archive", http.StatusBadRequest)
			return
		}
	}
	result, err := n.execute(ctx, input, operation, report)
	// Report controlled messages only. Never return raw filesystem errors or command output.
	if err != nil {
		result = subapp.NodeResult{Error: err.Error()}
	}
	if err := encoder.Encode(result); err != nil {
		log.Print("构建结果发送失败")
	}
}

// localProject checks the selected directory and application identity before reading any source files.
func (n *builder) localProject(in subapp.NodeBuild) (string, error) {
	if !n.local {
		return "", errors.New("该构建节点未启用本地源码")
	}
	root, err := filepath.EvalSymlinks(in.Source.Root)
	if err != nil || root == "/" {
		return "", errors.New("无法访问源码目录，请检查构建节点上的绝对路径和读取权限")
	}
	if n.projects != "" {
		rel, err := filepath.Rel(n.projects, root)
		if err != nil || !filepath.IsLocal(rel) {
			return "", errors.New("源码目录超出构建节点允许的范围")
		}
	}
	project, err := readProject(root)
	if err != nil {
		return "", errors.New("请确认源码目录包含可读取且格式正确的 omw.json")
	}
	if project.ID != in.Slug {
		return "", errors.New("omw.json 中的应用标识与当前应用不一致")
	}
	return root, nil
}

// execute resolves, previews or builds exactly the requested snapshot in a disposable directory.
func (n *builder) execute(ctx context.Context, in subapp.NodeBuild, operation string, report func(string)) (subapp.NodeResult, error) {
	var out subapp.NodeResult
	src := in.Source
	assemble := operation == subapp.NodeBuildSource
	if src.Kind == subapp.SourceLocal {
		root, err := n.localProject(in)
		if err != nil {
			return out, err
		}
		if operation == subapp.NodeValidate {
			return subapp.NodeResult{Root: root}, nil
		}
		// A symlink retargeted after confirmation must not silently select a different checkout.
		if root != src.Root {
			return out, errors.New("源码目录已发生变化，请重新保存来源")
		}
	}
	if src.Kind == subapp.SourceImage {
		ref, err := name.ParseReference(src.Image, name.StrictValidation)
		if err != nil || !slices.Contains(n.repos, ref.Context().Name()) {
			return out, errors.New("镜像仓库未获节点批准")
		}
		if !assemble {
			head, err := remote.Head(ref, remote.WithContext(ctx), remote.WithAuthFromKeychain(authn.DefaultKeychain))
			if err != nil {
				return out, errors.New("读取镜像摘要失败，请检查镜像地址和节点登录状态")
			}
			out.Revision = head.Digest.String()
			return out, nil
		}
		if digest, ok := ref.(name.Digest); ok && digest.DigestStr() != in.Revision {
			return out, errors.New("指定镜像摘要与来源不符")
		}
		pin := ref.Context().Name() + "@" + in.Revision
		report("正在拉取固定摘要镜像 · linux/" + runtime.GOARCH)
		cmd := exec.CommandContext(ctx, "docker", "pull", "--platform", "linux/"+runtime.GOARCH, pin)
		if err := runWithProgress(cmd, report); err != nil {
			return out, errors.New("拉取固定摘要镜像失败，请检查节点架构和仓库权限")
		}
		report("镜像拉取完成")
		out.Revision = in.Revision
		return out, nil
	}
	workspace, err := os.MkdirTemp("", "omw-build-*")
	if err != nil {
		return out, errors.New("创建构建目录失败")
	}
	defer os.RemoveAll(workspace)
	// The macOS temporary root may itself be a symlink. Use canonical roots for containment checks.
	realWorkspace, err := filepath.EvalSymlinks(workspace)
	if err != nil {
		return out, errors.New("解析构建目录失败")
	}
	dir := filepath.Join(realWorkspace, "source")
	if err = os.Mkdir(dir, 0700); err != nil {
		return out, errors.New("无法准备源码目录")
	}
	if operation == subapp.NodeBuildWorkspace {
		if err = unpackWorkspace(dir, in.Archive); err != nil {
			return out, errors.New("工作区快照无效")
		}
		out.Revision = fmt.Sprintf("sha256:%x", sha256.Sum256(in.Archive))
	} else if src.Kind == subapp.SourceGit {
		u, _ := url.Parse(src.Repository)
		if !slices.Contains(n.hosts, strings.ToLower(u.Host)) {
			return out, errors.New("Git 主机未获节点批准")
		}
		// A clean checkout cannot inherit a developer's working tree, hooks or local URL rewrites.
		// Only non-interactive HTTPS Git operations are available in this temporary checkout.
		git := func(args ...string) ([]byte, error) {
			cmd := exec.CommandContext(ctx, "git", append([]string{"-c", "http.followRedirects=false", "-c", "core.hooksPath=/dev/null", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always"}, args...)...)
			cmd.Dir = dir
			cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null", "GIT_ALLOW_PROTOCOL=https")
			return cmd.Output()
		}
		branch := "refs/heads/" + src.Branch
		if _, err = git("check-ref-format", branch); err != nil {
			return out, errors.New("Git 分支名称无效")
		}
		if !assemble {
			raw, err := git("ls-remote", "--exit-code", "--refs", src.Repository, branch)
			if err != nil {
				return out, errors.New("无法读取分支，请检查仓库地址、分支和节点只读凭据")
			}
			out.Revision, _, _ = strings.Cut(string(raw), "\t")
			in.Revision = out.Revision
			if !in.ValidRevision() {
				return out, errors.New("分支提交标识无效")
			}
			if operation == subapp.NodeCheck {
				return out, nil
			}
		}
		if _, err = git("init", "--quiet", "--template="); err != nil {
			return out, errors.New("初始化临时仓库失败")
		}
		report("正在拉取指定的 Git 提交")
		if _, err = git("fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", src.Repository, in.Revision); err != nil {
			return out, errors.New("无法获取已选提交，请重新检查更新")
		}
		report("正在检出源码")
		if _, err = git("checkout", "--detach", in.Revision); err != nil {
			return out, errors.New("检出指定提交失败")
		}
		out.Revision = in.Revision
		dir, err = projectPath(dir, src.Root)
		if err != nil {
			return out, errors.New("Git 构建目录无效")
		}
	} else {
		report("正在复制本地源码并校验快照")
		if err = stage(src.Root, dir); err != nil {
			return out, errors.New("读取本地源码失败，请检查目录或符号链接")
		}
		out.Revision, err = snapshotDigest(dir)
		if err != nil {
			return out, errors.New("计算源码摘要失败")
		}
		if operation == subapp.NodeCheck {
			return out, nil
		}
		if assemble && in.Revision != out.Revision {
			return out, errors.New("本地代码已变更，请重新检查更新")
		}
	}
	repo := "omw.local/system/" + in.Slug
	if operation == subapp.NodeBuildWorkspace {
		repo = subapp.WorkspaceRepository
	}
	if !slices.Contains(n.repos, repo) {
		return out, errors.New("节点未批准该应用的构建镜像仓库")
	}
	if operation == subapp.NodePreview {
		project, err := readProject(dir)
		if err != nil || project.ID != in.Slug {
			return out, errors.New("请检查 omw.json 和应用标识")
		}
		// Validate with the same repository as the CLI, without executing the Dockerfile.
		manifest, err := project.Manifest(repo + ":preview")
		if err != nil {
			return out, errors.New("omw.json 运行声明无效，请检查环境变量、权限和服务配置")
		}
		manifest.Components.API.Image = ""
		out.Manifest = &manifest
		return out, nil
	}
	tool, err := os.Executable()
	if err != nil {
		return out, errors.New("找不到构建工具")
	}
	dest := filepath.Join(workspace, "bundles")
	// Run the same filtered project pipeline as the CLI, without overwriting the system catalog.
	args := []string{"-id", in.Slug, "-out", dest}
	if operation == subapp.NodeBuildWorkspace {
		args = append(args, "-registry", subapp.WorkspaceRepository)
	}
	cmd := exec.CommandContext(ctx, tool, append(args, dir)...)
	report("正在准备 Docker 构建上下文 · linux/" + runtime.GOARCH)
	cmd.Env = append(cmd.Environ(), "BUILDKIT_PROGRESS=plain")
	if err = runWithProgress(cmd, report); err != nil {
		return out, errors.New("构建失败，请检查 omw.json、应用标识、Dockerfile 和依赖")
	}
	report("镜像构建完成，正在读取制品清单")
	out.Bundle, err = os.ReadFile(filepath.Join(dest, in.Slug+".zip"))
	if err != nil {
		return out, errors.New("读取构建结果失败")
	}
	return out, nil
}

// unpackWorkspace allows only bounded regular files in a fresh private directory, never links or host paths.
func unpackWorkspace(dir string, raw []byte) error {
	archive := tar.NewReader(bytes.NewReader(raw))
	for count := 0; ; count++ {
		h, err := archive.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil || count >= subapp.MaxReleaseFiles || h.Typeflag != tar.TypeReg || h.Size > subapp.MaxFileBytes || len(h.Name) > 1024 || !fs.ValidPath(h.Name) || h.Name == "." || strings.ContainsAny(h.Name, "\\:\x00\r\n") {
			return subapp.ErrArchiveInvalid
		}
		for _, part := range strings.Split(strings.ToLower(h.Name), "/") {
			if excluded(part) {
				return subapp.ErrArchiveInvalid
			}
		}
		dest := filepath.Join(dir, h.Name)
		if err = os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
			return err
		}
		// Docker COPY retains file modes. The outer temporary directory is private, but the non-root app must read its sources.
		file, err := os.OpenFile(dest, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if err != nil {
			return err
		}
		_, err = io.CopyN(file, archive, h.Size)
		if err = errors.Join(err, file.Close()); err != nil {
			return err
		}
	}
}

// snapshotDigest hashes the exact filtered tree including executable bits and symlink targets.
func snapshotDigest(root string) (string, error) {
	h := sha256.New()
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		fmt.Fprintf(h, "%q %d ", strings.TrimPrefix(path, root), info.Mode())
		if d.Type()&os.ModeSymlink != 0 {
			link, err := os.Readlink(path)
			fmt.Fprintf(h, "%q", link)
			return err
		}
		if d.IsDir() {
			return nil
		}
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		fmt.Fprintf(h, "%d:", info.Size())
		_, err = io.Copy(h, file)
		return errors.Join(err, file.Close())
	})
	return fmt.Sprintf("sha256:%x", h.Sum(nil)), err
}
