package subapp

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	workbench_storage "github.com/devin/oh-my-workbench/api/internal/platform/workbench-storage"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

type publicationQuery struct {
	ProjectRoot    string `json:"projectRoot" help:"Project directory relative to this workspace, containing omw.json. For example apps/calendar."`
	AppID          string `json:"appId,omitempty" help:"Omit for first publication. To update an existing app use its exact app.<slug> ID from the conversation. The slug must match."`
	ReleaseVersion string `json:"releaseVersion,omitempty" help:"Optional release label such as v1.0.0. Defaults to the next version."`
}

// PublicationAction pins the reviewed snapshot and binds the installation to its project on first publication.
func (s *Service) PublicationAction(rootKey string, installations map[string]int64, remember func(context.Context, *repository.Store, string, int64) error) appaction.Action {
	schema, decode := appaction.Arguments[publicationQuery]()
	return appaction.Action{
		AppMode: appaction.AppPublicationMode, ToolName: appaction.AppPublicationTool, Title: "发布工作区应用",
		Description: "Publish only when requested. For updates use the current projectRoot returned by inspect_app overview and its installed appId. Packages public/ for static projects or builds the reviewed fullstack snapshot. Registers the app on its first successful release. Returns appId and releaseId. To go live inspect settings, configure and deploy with manage_app, then verify health. Never retry an uncertain publication.",
		Schema:      schema, Effect: appaction.Destructive,
		Prepare: func(ctx context.Context, raw string) (appaction.Call, error) {
			var zero appaction.Call
			q, _, err := decode(raw)
			if err != nil || !projectPath(q.ProjectRoot) || q.ProjectRoot == "." || len(q.ProjectRoot) > 256 || validateReleaseVersion(q.ReleaseVersion) != nil {
				return zero, appaction.ErrArguments
			}
			started := time.Now()
			ws, err := s.repo.AgentWorkspace.ActiveByRoot(ctx, rootKey)
			if err != nil {
				return zero, err
			}
			if ws.Status != workspace.StatusReady {
				return zero, domain.ErrWorkspaceSource
			}
			source := domain.ContainerSource{Kind: domain.SourceBuild, WorkspaceID: ws.ID, Root: q.ProjectRoot}
			reg := registration{source: domain.SourceBuild, version: q.ReleaseVersion}
			var app repository.SubApp
			if q.AppID != "" {
				id, ok := installations[q.AppID]
				if !ok {
					return zero, appaction.ErrArguments
				}
				app, err = s.repo.SubApp.App(ctx, id)
				if err != nil {
					return zero, err
				}
				if app.CatalogReleaseID != nil || s.systemApp(app.Slug) != nil {
					return zero, appaction.ErrArguments
				}
				bound, err := configuredSource(app)
				if err != nil {
					return zero, err
				}
				if bound.Kind != "" && bound.Kind != domain.SourceBuild {
					return zero, appaction.ErrArguments
				}
				if bound.WorkspaceID != 0 && bound != source {
					return zero, fmt.Errorf("%w：工作区或项目目录与已保存的来源不一致，请先在版本发布中修改来源", domain.ErrConflict)
				}
			}
			project, contract, err := s.workspaceProject(ctx, rootKey, source, app)
			if err != nil {
				return zero, err
			}
			if q.AppID == "" {
				app, err = s.newApp(req.CreateAppRequest{Slug: project.ID, Name: project.Name, Summary: project.Description})
				if err != nil {
					return zero, err
				}
				if err = s.checkNewSlug(ctx, app.Slug); err != nil {
					return zero, err
				}
				reg.onCreate = remember
			} else if app.Slug != project.ID {
				return zero, appaction.ErrArguments
			}
			binding, err := json.Marshal(source)
			if err != nil {
				return zero, err
			}
			if reg.onCreate != nil {
				app.BuildSource = binding
			}
			if reg.version == "" {
				reg.version, err = s.repo.SubApp.NextReleaseVersion(ctx, app.ID)
				if err != nil {
					return zero, err
				}
				if reg.version == "" {
					return zero, domain.ErrInvalid
				}
			}
			template := domain.TemplateFullstack
			if project.Template == domain.TemplateStatic {
				template = domain.TemplateStatic
			}
			plan := buildPlan{input: domain.NodeBuild{Slug: app.Slug, Source: source}}
			err = s.snapshot(ctx, rootKey, project, contract, &plan)
			if err != nil {
				return zero, err
			}
			input := plan.input
			reg.provenance, err = json.Marshal(input)
			if err != nil {
				return zero, err
			}
			operation := "登记新版本，暂不上线"
			if reg.onCreate != nil {
				operation = "注册应用并登记首个版本，暂不上线"
			}
			preview := map[string]any{"application": app.Name + " (" + app.Slug + ")", "operation": operation, "projectRoot": q.ProjectRoot, "template": template, "revision": input.Revision, "version": reg.version}
			return appaction.Call{Preview: preview, Execute: func(ctx context.Context, actor appaction.Actor) (appaction.Result, error) {
				// The installation does not exist before its first successful publication.
				job := repository.SubAppBuild{
					ID: idgen.Next(), AppID: app.ID, Source: binding, Revision: input.Revision, CreatedAt: started,
					Steps: []repository.BuildStep{
						{Phase: domain.BuildResolving, At: started},
						{Phase: domain.BuildRunning, At: time.Now()},
					},
				}
				bundle := input.Archive
				if template == domain.TemplateFullstack {
					result, err := s.nodeRequest(ctx, domain.NodeBuildWorkspace, input, nil)
					if err != nil {
						return appaction.Result{}, fmt.Errorf("%w：%w", domain.ErrWorkspaceBuild, err)
					}
					bundle = result.Bundle
				}
				if reg.onCreate != nil {
					app.CreatedBy = actor.UserID
				}
				job.Steps = append(job.Steps, repository.BuildStep{Phase: domain.BuildRegistering, At: time.Now()})
				reg.agentBuild = &job
				release, err := s.register(ctx, actor.UserID, app, bundle, reg)
				if err != nil {
					return appaction.Result{}, err
				}
				// The transaction has committed. The current run may now inspect and deploy this installation.
				key := appaction.InstalledPrefix + app.Slug
				installations[key] = app.ID
				receipt := map[string]any{"appId": key, "slug": app.Slug, "releaseId": fmt.Sprint(release.ID), "releaseVersion": release.Version, "live": release.Live}
				return appaction.Result{Data: receipt, Receipt: receipt}, nil
			}}, nil
		},
	}
}

// legacyStaticSource preserves old public/ projects without ever executing a legacy build command.
func legacyStaticSource(app repository.SubApp) (domain.ContainerSource, bool) {
	p := app.LegacyProject
	if p == nil || p.Template != domain.TemplateStatic || p.Command != "" || p.Output != "public" || p.WorkspaceID <= 0 || !projectPath(p.Root) || len(p.Root) > 256 {
		return domain.ContainerSource{}, false
	}
	return domain.ContainerSource{Kind: domain.SourceBuild, WorkspaceID: p.WorkspaceID, Root: p.Root}, true
}

// previewWorkspace resolves the server-owned binding and verifies a pinned revision before any build.
func (s *Service) previewWorkspace(ctx context.Context, app repository.SubApp, plan *buildPlan) error {
	source := &plan.input.Source
	var ws repository.AgentWorkspace
	var err error
	if source.WorkspaceID == 0 {
		ws, source.Root, err = s.legacyWorkspace(ctx, app.Slug)
		if err != nil {
			return err
		}
		source.WorkspaceID = ws.ID
	} else {
		ws, err = s.repo.AgentWorkspace.Get(ctx, source.WorkspaceID)
		if errors.Is(err, agent_domain.ErrNotFound) || ws.ArchivedAt != nil {
			return fmt.Errorf("%w：工作区已归档或不存在，请修改来源", domain.ErrInvalid)
		}
		if err != nil {
			return err
		}
	}
	if ws.Status != workspace.StatusReady {
		return fmt.Errorf("%w：工作区尚未就绪", domain.ErrInvalid)
	}
	project, contract, err := s.workspaceProject(ctx, ws.RootKey, *source, app)
	if err != nil {
		return err
	}
	if project.ID != app.Slug {
		return fmt.Errorf("%w：omw.json 中的应用标识与当前应用不符", domain.ErrInvalid)
	}
	return s.snapshot(ctx, ws.RootKey, project, contract, plan)
}

// legacyWorkspace recognizes only a unique Agent starter with a matching omw.json, never a guessed host path.
func (s *Service) legacyWorkspace(ctx context.Context, slug string) (repository.AgentWorkspace, string, error) {
	spaces, err := s.repo.AgentWorkspace.List(ctx)
	if err != nil {
		return repository.AgentWorkspace{}, "", err
	}
	match, root, err := s.findWorkspaceProject(ctx, spaces, slug)
	if err == nil && root == "" {
		err = fmt.Errorf("%w：未找到对应的工作区项目，请在「修改来源」中指定项目目录", domain.ErrInvalid)
	}
	return match, root, err
}

// findWorkspaceProject matches the starter directory and its declared ID within the supplied workspaces.
func (s *Service) findWorkspaceProject(ctx context.Context, spaces []repository.AgentWorkspace, slug string) (repository.AgentWorkspace, string, error) {
	var match repository.AgentWorkspace
	var root string
	for _, ws := range spaces {
		entries, err := s.opts.WorkspaceStorage.ListTree(ctx, ws.RootKey, "apps")
		if errors.Is(err, workbench_storage.ErrNotFound) {
			continue
		}
		if err != nil {
			return match, "", err
		}
		for _, entry := range entries {
			if !entry.IsDir {
				continue
			}
			if entry.Name != slug {
				suffix, ok := strings.CutPrefix(entry.Name, slug+"-")
				if !ok {
					continue
				}
				if _, err := strconv.ParseUint(suffix, 10, 64); err != nil {
					continue
				}
			}
			candidate := path.Join("apps", entry.Name)
			data, _, err := s.opts.WorkspaceStorage.ReadFileBytes(ctx, ws.RootKey, path.Join(candidate, "omw.json"))
			if errors.Is(err, workbench_storage.ErrNotFound) {
				continue
			}
			if err != nil {
				return match, "", err
			}
			p, err := domain.ParseProject(data)
			if err != nil || p.ID != slug {
				continue
			}
			if root != "" {
				return match, "", fmt.Errorf("%w：找到多个同名项目，请在「修改来源」中选择工作区和项目目录", domain.ErrInvalid)
			}
			match, root = ws, candidate
		}
	}
	return match, root, nil
}

// workspaceProject checks the project contract and builder before collecting files for approval.
func (s *Service) workspaceProject(ctx context.Context, rootKey string, source domain.ContainerSource, existing repository.SubApp) (domain.Project, []byte, error) {
	contract, _, err := s.opts.WorkspaceStorage.ReadFileBytes(ctx, rootKey, path.Join(source.Root, "omw.json"))
	if errors.Is(err, workbench_storage.ErrNotFound) && existing.LegacyProject != nil {
		// Original static projects had no omw.json and their manifests omitted the app summary.
		// Only the exact pre-existing binding may supply their identity.
		if legacy, ok := legacyStaticSource(existing); ok && source == legacy {
			return domain.Project{ID: existing.Slug, Name: existing.Name, Template: domain.TemplateStatic}, nil, nil
		}
	}
	if err != nil {
		return domain.Project{}, nil, fmt.Errorf("%w: %w", domain.ErrWorkspaceSource, err)
	}
	project, err := domain.ParseProject(contract)
	if err != nil {
		return domain.Project{}, nil, fmt.Errorf("%w: %w", domain.ErrWorkspaceSource, err)
	}
	if project.Template != domain.TemplateStatic && (s.opts.BuilderSocket == "" || !slices.Contains(s.opts.Registry.Repositories, domain.WorkspaceRepository)) {
		return domain.Project{}, nil, domain.ErrWorkspaceBuilder
	}
	return project, contract, nil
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

// snapshot pins workspace files and embeds the selected icon in the release preview.
func (s *Service) snapshot(ctx context.Context, key string, project domain.Project, contract []byte, plan *buildPlan) error {
	root := plan.input.Source.Root
	required := map[string]bool{}
	var iconPath string
	var iconData []byte
	if strings.HasSuffix(project.Icon, ".png") {
		// Resolve against the project root before static builds narrow the archive to public/.
		name := strings.TrimPrefix(project.Icon, "./")
		if !projectPath(name) {
			return fmt.Errorf("%w：图标路径不在可发布的项目文件中", domain.ErrWorkspaceSource)
		}
		if project.Template != domain.TemplateStatic {
			required[name] = true
		}
		iconPath = path.Join(root, name)
		data, _, err := s.opts.WorkspaceStorage.ReadFileBytes(ctx, key, iconPath)
		if err != nil {
			return fmt.Errorf("%w：无法读取应用图标 %s：%w", domain.ErrWorkspaceSource, name, err)
		}
		if len(data) > domain.MaxIconBytes {
			return fmt.Errorf("%w：应用图标不能超过 32 KiB", domain.ErrWorkspaceSource)
		}
		iconData = data
		project.Icon = domain.IconPNGPrefix + base64.StdEncoding.EncodeToString(data)
	}
	var revision string
	files := map[string]string{}
	var buf bytes.Buffer
	var web *zip.Writer
	var container *tar.Writer
	if project.Template == domain.TemplateStatic {
		if err := domain.ValidateIcon(project.Icon); err != nil {
			return fmt.Errorf("%w: %w", domain.ErrWorkspaceSource, err)
		}
		root = path.Join(root, "public")
		required["index.html"] = true
		if len(contract) > 0 {
			required["app.js"] = true
		}
		web = zip.NewWriter(&buf)
		manifest, err := web.Create("manifest.json")
		if err != nil {
			return err
		}
		component := domain.WebComponent{Type: domain.ComponentStatic, Root: "public", Entry: "index.html"}
		plan.manifest = domain.Manifest{SchemaVersion: domain.SchemaVersion, Name: project.Name, Icon: project.Icon, Description: strings.TrimSpace(project.Description), Navigation: &domain.Navigation{Path: "/"}, Components: &domain.Components{Web: &component}}
		if err = json.NewEncoder(manifest).Encode(plan.manifest); err != nil {
			return err
		}
	} else {
		manifest, err := project.Manifest(domain.WorkspaceRepository + ":preview")
		if err != nil {
			return fmt.Errorf("%w: %w", domain.ErrWorkspaceSource, err)
		}
		manifest.Components.API.Image = ""
		plan.manifest = manifest
		container = tar.NewWriter(&buf)
		required["omw.json"] = true
		required[project.Build.Dockerfile] = true
		required["public/index.html"] = true
		required["public/app.js"] = true
		required["server/api.mjs"] = true
	}
	dirs := []string{"."}
	count, total := 0, 0
	for len(dirs) > 0 {
		dir := dirs[0]
		dirs = dirs[1:]
		entries, err := s.opts.WorkspaceStorage.ListTree(ctx, key, path.Join(root, dir))
		if err != nil {
			return fmt.Errorf("%w：无法读取目录 %s：%w", domain.ErrWorkspaceSource, path.Join(root, dir), err)
		}
		for _, e := range entries {
			if e.Name == "." || strings.Contains(e.Name, "/") || !projectPath(e.Name) {
				continue
			}
			name := path.Join(dir, e.Name)
			count++
			if count > domain.MaxReleaseFiles || len(name) > 1024 {
				return domain.ErrArchiveTooLarge
			}
			if e.IsDir {
				dirs = append(dirs, name)
				continue
			}
			// The builder reads the PNG from the archive, so pin the exact bytes used for preview.
			filePath := path.Join(root, name)
			data := iconData
			if filePath != iconPath {
				data, _, err = s.opts.WorkspaceStorage.ReadFileBytes(ctx, key, filePath)
				if err != nil {
					return fmt.Errorf("%w：无法读取 %s：%w", domain.ErrWorkspaceSource, name, err)
				}
			}
			if required[name] && len(bytes.TrimSpace(data)) > 0 {
				delete(required, name)
			}
			total += len(data)
			if len(data) > domain.MaxFileBytes || total > domain.MaxWorkspaceArchive {
				return domain.ErrArchiveTooLarge
			}
			if web != nil {
				files[name] = fmt.Sprintf("%x", sha256.Sum256(data))
				file, err := web.Create("public/" + name)
				if err != nil {
					return err
				}
				if _, err = file.Write(data); err != nil {
					return err
				}
			} else {
				// Never let a changed contract select a different build than the one shown for review.
				if name == "omw.json" && !bytes.Equal(data, contract) {
					return domain.ErrConflict
				}
				if err = container.WriteHeader(&tar.Header{Name: name, Mode: 0644, Size: int64(len(data))}); err != nil {
					return err
				}
				if _, err = container.Write(data); err != nil {
					return err
				}
			}
		}
	}
	if len(required) > 0 {
		return domain.ErrWorkspaceSource
	}
	if web != nil {
		if err := web.Close(); err != nil {
			return err
		}
	} else if err := container.Close(); err != nil {
		return err
	}
	if buf.Len() > domain.MaxWorkspaceArchive {
		return domain.ErrArchiveTooLarge
	}
	if web != nil {
		// Old static releases have only the canonical component digest, independent of ZIP order.
		manifest, err := json.Marshal(plan.manifest)
		if err != nil {
			return err
		}
		digest, err := plan.manifest.Components.WebDigest(files)
		if err != nil {
			return err
		}
		revision = "sha256:" + domain.ComponentDigest(manifest, digest, domain.ImagePin{})
	} else {
		revision = fmt.Sprintf("sha256:%x", sha256.Sum256(buf.Bytes()))
	}
	if plan.input.Revision != "" && plan.input.Revision != revision {
		return fmt.Errorf("%w：工作区源码已更改，请重新检查版本", domain.ErrConflict)
	}
	plan.input.Archive = buf.Bytes()
	plan.input.Revision = revision
	return nil
}
