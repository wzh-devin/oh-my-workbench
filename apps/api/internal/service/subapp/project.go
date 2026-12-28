package subapp

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"io/fs"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/buildsandbox"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"gorm.io/gorm"
)

// createProject commits a new source workspace and its application together. Linking existing code never writes files.
func (s *Service) createProject(ctx context.Context, app *repository.SubApp, input subapp_req.CreateAppRequest) error {
	if input.Template == "" && input.WorkspaceID == 0 {
		return s.repo.SubApp.CreateApp(ctx, app)
	}
	project := subapp_req.Project{Root: ".", Output: "public", WorkspaceID: input.WorkspaceID}
	if input.Template == "" {
		if _, err := s.sourceWorkspace(ctx, project.WorkspaceID); err != nil {
			return err
		}
		raw, err := json.Marshal(project)
		if err != nil {
			return err
		}
		app.Project = raw
		return s.repo.SubApp.CreateApp(ctx, app)
	}
	if s.opts.WorkspaceStorage == nil {
		return fmt.Errorf("%w：请先启用工作区存储", domain.ErrInvalid)
	}
	title := html.EscapeString(app.Name)
	files := map[string]string{"public/index.html": fmt.Sprintf(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>%[1]s</title>
  <style>
    body { font: 16px/1.6 system-ui; max-width: 48rem; margin: 12vh auto; padding: 0 1.5rem; color: #20242c }
    p { color: #586070 }
  </style>
</head>
<body>
  <main>
    <h1>%[1]s</h1>
    <p>欢迎使用%[1]s。</p>
  </main>
</body>
</html>
`, title)}
	if input.Template == domain.TemplateNode {
		project.Command = "node build.mjs"
		project.Output = "dist"
		files["build.mjs"] = `import { cp, readFile } from "node:fs/promises"

const html = await readFile("public/index.html", "utf8")
if (!html.includes("<title>")) throw new Error("首页缺少标题")
await cp("public", "dist", { recursive: true })
console.log("已生成 dist/index.html")
`
	}
	ws := workspace.New(workspace.Options{Storage: s.opts.WorkspaceStorage, Store: s.repo})
	_, err := ws.CreateWithFiles(ctx, app.Name, files, func(record repository.AgentWorkspace) error {
		project.WorkspaceID = record.ID
		raw, err := json.Marshal(project)
		if err != nil {
			return err
		}
		app.Project = raw
		return s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
			if err := tx.AgentWorkspace.Create(ctx, record); err != nil {
				return err
			}
			return tx.SubApp.CreateApp(ctx, app)
		})
	})
	return err
}

// sourceWorkspace resolves only active, stored workspaces, including on a rebuild after archival.
func (s *Service) sourceWorkspace(ctx context.Context, id int64) (repository.AgentWorkspace, error) {
	ws, err := s.repo.AgentWorkspace.Get(ctx, id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return ws, err
	}
	if err != nil || ws.ArchivedAt != nil || ws.Status != workspace.StatusReady || s.opts.WorkspaceStorage == nil {
		return ws, fmt.Errorf("%w：源码工作区不可用，请恢复或重新选择", domain.ErrInvalid)
	}
	return ws, nil
}

// projectPath excludes non-portable paths, local credentials and dependency caches from the build context.
func projectPath(name string) bool {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:\x00\r\n") {
		return false
	}
	for _, part := range strings.Split(strings.ToLower(name), "/") {
		switch part {
		case ".git", ".secrets", "node_modules", ".env", ".npmrc", "id_rsa", "id_ed25519":
			return false
		}
		if strings.HasPrefix(part, ".env.") || strings.HasSuffix(part, ".key") || strings.HasSuffix(part, ".pem") {
			return false
		}
	}
	return true
}

// SaveProject updates only the source binding and build profile, keeping live configuration intact.
func (s *Service) SaveProject(ctx context.Context, id int64, input subapp_req.ProjectRequest) error {
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return err
	}
	if app.CatalogReleaseID != nil || len(app.BuildSource) > 0 || app.Version != input.Version {
		return domain.ErrConflict
	}
	p := input.Project
	if !projectPath(p.Root) || !projectPath(p.Output) || p.Output == "." || strings.ContainsRune(p.Command, 0) {
		return fmt.Errorf("%w：请使用项目内的相对路径，产物目录不能为根目录", domain.ErrInvalid)
	}
	if _, err = s.sourceWorkspace(ctx, p.WorkspaceID); err != nil {
		return err
	}
	if err = p.Environment.Validate(); err != nil {
		return fmt.Errorf("%w：%v", domain.ErrInvalid, err)
	}
	p.Command = strings.TrimSpace(p.Command)
	if p.Command != "" {
		if s.opts.DeployerSocket == "" {
			return fmt.Errorf("%w：节点未启用构建沙箱", domain.ErrInvalid)
		}
		client := protocol.NewClient[protocol.SandboxSpec](s.opts.DeployerSocket, protocol.Build)
		choices, err := client.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: protocol.Images})
		if err != nil {
			return err
		}
		if p.Environment.Image != "" && !slices.Contains(choices.Images, p.Environment.Image) {
			return fmt.Errorf("%w：请选择节点允许的镜像", domain.ErrInvalid)
		}
	}
	app.Project, err = json.Marshal(p)
	if err != nil {
		return err
	}
	app.UpdatedAt = time.Now()
	return s.repo.SubApp.UpdateApp(ctx, &app)
}

// snapshot reads a bounded copy through workspace-storage, never mounting writable sources in a build.
func (s *Service) snapshot(ctx context.Context, key string, p subapp_req.Project) (*bytes.Buffer, error) {
	root := p.Root
	if p.Command == "" {
		root = path.Join(root, p.Output)
	}
	var buf bytes.Buffer
	writer := tar.NewWriter(&buf)
	dirs := []string{"."}
	count := 0
	for len(dirs) > 0 {
		dir := dirs[0]
		dirs = dirs[1:]
		entries, err := s.opts.WorkspaceStorage.ListTree(ctx, key, path.Join(root, dir))
		if err != nil {
			return nil, fmt.Errorf("%w：无法读取目录 %s，请检查源码和产物路径", domain.ErrInvalid, path.Join(root, dir))
		}
		for _, e := range entries {
			if e.Name == "." || strings.Contains(e.Name, "/") || !projectPath(e.Name) {
				continue
			}
			name := path.Join(dir, e.Name)
			if p.Command != "" && name == p.Output {
				continue
			}
			count++
			if count > domain.MaxReleaseFiles || len(name) > 1024 {
				return nil, domain.ErrArchiveTooLarge
			}
			if e.IsDir {
				dirs = append(dirs, name)
				continue
			}
			data, _, err := s.opts.WorkspaceStorage.ReadFileBytes(ctx, key, path.Join(root, name))
			if err != nil {
				return nil, fmt.Errorf("%w：无法读取 %s", domain.ErrInvalid, name)
			}
			if len(data) > domain.MaxFileBytes || buf.Len()+len(data) > 64<<20 {
				return nil, domain.ErrArchiveTooLarge
			}
			if err = writer.WriteHeader(&tar.Header{Name: name, Mode: 0644, Size: int64(len(data))}); err != nil {
				return nil, err
			}
			if _, err = writer.Write(data); err != nil {
				return nil, err
			}
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return &buf, nil
}

// webBundle maps regular output files into the existing release protocol. No host extraction of build tar.
func webBundle(src io.Reader, name string) ([]byte, error) {
	var buf bytes.Buffer
	zipWriter := zip.NewWriter(&buf)
	manifest, err := zipWriter.Create("manifest.json")
	if err != nil {
		return nil, err
	}
	web := domain.WebComponent{Type: domain.ComponentStatic, Root: "public", Entry: "index.html"}
	if err = json.NewEncoder(manifest).Encode(domain.Manifest{SchemaVersion: domain.SchemaVersion, Name: name, Navigation: &domain.Navigation{Path: "/"}, Components: &domain.Components{Web: &web}}); err != nil {
		return nil, err
	}
	archive := tar.NewReader(src)
	var total int64
	index := false
	for n := 0; n < domain.MaxReleaseFiles; n++ {
		h, err := archive.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, domain.ErrArchiveInvalid
		}
		if h.Typeflag == tar.TypeDir {
			continue
		}
		file := strings.TrimPrefix(h.Name, "./")
		if h.Typeflag != tar.TypeReg || !projectPath(file) || file == "." {
			return nil, fmt.Errorf("%w：产物含链接、凭据或非法路径", domain.ErrArchiveInvalid)
		}
		total += h.Size
		if total > 64<<20 || h.Size > domain.MaxFileBytes || n == domain.MaxReleaseFiles-1 {
			return nil, domain.ErrArchiveTooLarge
		}
		if file == "index.html" {
			index = true
		}
		target, err := zipWriter.Create("public/" + file)
		if err != nil {
			return nil, err
		}
		if _, err = io.Copy(target, archive); err != nil {
			return nil, err
		}
	}
	if !index {
		return nil, fmt.Errorf("%w：产物目录缺少 index.html", domain.ErrManifestMissing)
	}
	if err = zipWriter.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// Build creates one candidate from the reviewed version. Publication still requires the configuration wizard.
func (s *Service) Build(ctx context.Context, user, id int64, input subapp_req.BuildRequest, log func(string, string) error) (subapp_resp.ReleaseResponse, error) {
	var zero subapp_resp.ReleaseResponse
	app, err := s.repo.SubApp.App(ctx, id)
	if err != nil {
		return zero, err
	}
	if app.Version != input.Version || app.CatalogReleaseID != nil || len(app.Project) == 0 {
		return zero, domain.ErrConflict
	}
	if err = s.checkBuildVersion(ctx, id, input.ReleaseVersion); err != nil {
		return zero, err
	}
	var p subapp_req.Project
	if err = json.Unmarshal(app.Project, &p); err != nil {
		return zero, err
	}
	ws, err := s.sourceWorkspace(ctx, p.WorkspaceID)
	if err != nil {
		return zero, err
	}
	if err = log("step", "读取工作区 · "+ws.Name+"\n"); err != nil {
		return zero, err
	}
	source, err := s.snapshot(ctx, ws.RootKey, p)
	if err != nil {
		return zero, err
	}
	var bundle []byte
	if p.Command == "" {
		bundle, err = webBundle(source, app.Name)
	} else {
		if err = log("step", "启动独立构建沙箱\n"); err != nil {
			return zero, err
		}
		command := p.Command
		// Only online app builds can use the image's lazy launchers. Installed tools take priority.
		if !p.Environment.Offline {
			command = "if [ -d /opt/omw/build-bin ]; then export PATH=\"$PATH:/opt/omw/build-bin\"; fi\n" + command
		}
		task := buildsandbox.Task{Socket: s.opts.DeployerSocket, Environment: p.Environment, Source: source, Command: command, OutputDir: p.Output, Log: log, Collect: func(r io.Reader) error {
			var e error
			bundle, e = webBundle(r, app.Name)
			return e
		}}
		err = task.Run(ctx)
	}
	if err != nil {
		return zero, err
	}
	if err = log("step", "校验并登记制品 · "+p.Output+"/index.html\n"); err != nil {
		return zero, err
	}
	return s.register(ctx, user, app, bundle, registration{source: domain.SourceBuild, version: input.ReleaseVersion})
}
