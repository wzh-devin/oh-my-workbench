package subapp

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io/fs"
	"maps"
	"path"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

//go:embed starter
var starter embed.FS

type creationQuery struct {
	Name     string             `json:"name" help:"Display name, up to 60 characters."`
	Slug     string             `json:"slug" help:"Unique subdomain, 3-32 lowercase letters, digits or hyphens. Start with a letter."`
	Summary  string             `json:"summary" help:"What the app will do, up to 200 characters. No credentials."`
	Template string             `json:"template" options:"static,fullstack" help:"static for client-only apps. fullstack for APIs, shared data, secrets or external services."`
	Env      []creationVariable `json:"env,omitempty" help:"Fullstack only. Declare arbitrary middleware and API settings without values."`
}
type creationVariable struct {
	Key      string `json:"key" help:"Uppercase variable name. PORT and OMW_ are reserved."`
	Required bool   `json:"required"`
	Secret   bool   `json:"secret" help:"True for credentials and connection strings. Values are entered privately in App Center."`
}

// checkNewSlug prevents both a new starter and a first publication from shadowing an installed app.
func (s *Service) checkNewSlug(ctx context.Context, slug string) error {
	_, err := s.repo.SubApp.AppBySlug(ctx, slug)
	if errors.Is(err, domain.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	return domain.ErrSlugTaken
}

// checkNewProject also protects unpublished starters in the active workspace.
func (s *Service) checkNewProject(ctx context.Context, rootKey, slug string) error {
	if err := s.checkNewSlug(ctx, slug); err != nil {
		return err
	}
	_, root, err := s.findWorkspaceProject(ctx, []repository.AgentWorkspace{{RootKey: rootKey}}, slug)
	if err != nil {
		return err
	}
	if root != "" {
		return domain.ErrWorkspaceDraft
	}
	return nil
}

// CreationAction scaffolds only new projects. The slug is reserved at first publication.
func (s *Service) CreationAction(rootKey string) appaction.Action {
	schema, decode := appaction.Arguments[creationQuery]()
	return appaction.Action{
		AppMode: appaction.AppCreationMode, ToolName: appaction.AppCreationTool, Title: "创建应用", Schema: schema, Effect: appaction.Destructive,
		Description: "Scaffold a NEW project only. To change an existing app, inspect its overview and edit projectRoot in place, including static-to-fullstack upgrades. No installation, version or deployment is created. Read the project SDK and AGENTS.md, then implement and test the requested features. Only on a release request, use publish_app with projectRoot. Never pass credentials.",
		Prepare: func(ctx context.Context, raw string) (appaction.Call, error) {
			var zero appaction.Call
			q, _, err := decode(raw)
			if err != nil || strings.TrimSpace(q.Summary) == "" || strings.ContainsAny(q.Name+q.Summary, "\x00") || utf8.RuneCountInString(q.Name) > 60 || utf8.RuneCountInString(q.Summary) > 200 || len(q.Env) > domain.MaxEnvVariables || q.Template == domain.TemplateStatic && len(q.Env) > 0 {
				return zero, appaction.ErrArguments
			}
			app, err := s.newApp(req.CreateAppRequest{Name: q.Name, Slug: q.Slug, Summary: q.Summary})
			if err != nil {
				return zero, err
			}
			if err = s.checkNewProject(ctx, rootKey, app.Slug); err != nil {
				return zero, err
			}
			root := fmt.Sprintf("apps/%s-%d", app.Slug, app.ID)
			files, err := starterFiles(root, app, q)
			if err != nil {
				return zero, err
			}
			preview := map[string]any{"operation": "在当前工作区创建项目，暂不发布", "application": app.Name + " (" + app.Slug + ")", "template": q.Template, "projectRoot": root}
			var keys []string
			for _, v := range q.Env {
				keys = append(keys, v.Key)
			}
			if len(keys) > 0 {
				preview["envKeys"] = strings.Join(keys, ", ")
			}
			return appaction.Call{Preview: preview, Execute: func(ctx context.Context, _ appaction.Actor) (appaction.Result, error) {
				// Serialize the final check and write so two approvals cannot create parallel drafts.
				s.creation.Lock()
				defer s.creation.Unlock()
				if err := s.checkNewProject(ctx, rootKey, app.Slug); err != nil {
					return appaction.Result{}, err
				}
				if err := s.opts.WorkspaceStorage.CreateFiles(ctx, rootKey, files); err != nil {
					return appaction.Result{}, err
				}
				receipt := map[string]any{"slug": app.Slug, "projectRoot": root, "template": q.Template, "published": false}
				data := maps.Clone(receipt)
				data["files"] = slices.Sorted(maps.Keys(files))
				data["instructions"] = files[path.Join(root, "AGENTS.md")]
				data["builderConfigured"] = q.Template == domain.TemplateStatic || s.opts.BuilderSocket != "" && slices.Contains(s.opts.Registry.Repositories, domain.WorkspaceRepository)
				return appaction.Result{Data: data, Receipt: receipt}, nil
			}}, nil
		},
	}
}

// starterFiles renders trusted assets and checks the generated container contract before writing files.
func starterFiles(root string, app repository.SubApp, q creationQuery) (map[string]string, error) {
	files := map[string]string{}
	err := fs.WalkDir(starter, "starter", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel := strings.TrimPrefix(name, "starter/")
		if q.Template == domain.TemplateStatic && (strings.HasPrefix(rel, "server/") || rel == "Dockerfile") {
			return nil
		}
		b, err := starter.ReadFile(name)
		if err != nil {
			return err
		}
		files[path.Join(root, rel)] = strings.ReplaceAll(string(b), "{{title}}", html.EscapeString(app.Name))
		return nil
	})
	if err != nil {
		return nil, err
	}
	for _, v := range q.Env {
		if logging.SensitiveKey(v.Key) && !v.Secret {
			return nil, appaction.ErrArguments
		}
	}
	contract := map[string]any{
		"schemaVersion": domain.SchemaVersion,
		"id":            app.Slug, "name": app.Name, "description": app.Summary,
		"navigation": domain.Navigation{Path: "/"},
	}
	if q.Template == domain.TemplateFullstack {
		contract["runtime"] = map[string]any{"port": 8080, "healthCheckPath": "/ready"}
	} else {
		contract["template"] = domain.TemplateStatic
	}
	if len(q.Env) > 0 {
		contract["env"] = q.Env
	}
	raw, err := json.MarshalIndent(contract, "", "  ")
	if err != nil {
		return nil, err
	}
	p, err := domain.ParseProject(raw)
	if err != nil {
		return nil, appaction.ErrArguments
	}
	if q.Template == domain.TemplateFullstack {
		if _, err = p.Manifest(domain.WorkspaceRepository + ":preview"); err != nil {
			return nil, appaction.ErrArguments
		}
	}
	files[path.Join(root, "omw.json")] = string(raw)
	return files, nil
}
