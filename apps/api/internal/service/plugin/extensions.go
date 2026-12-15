package plugin

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"path"
	"slices"
	"strconv"
	"unicode/utf8"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/platform/sandbox"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// extensionHref is where the composer sends the user to manage an external toolset.
const extensionHref = "/agent/settings/plugins"

// Every skill exposes one action that reads its bundled files; the catalog and the app share its mode and title.
const (
	skillReadMode  = ".read_resource"
	skillReadTitle = "读取技能资料"
)

// extensionID derives a stable chat ID for one component. The prefix keeps external IDs out of the built-in namespace,
// and hex keeps it valid as both an app ID and the first segment of an app mode.
func extensionID(prefix string, installID int64, kind, name string) string {
	sum := sha256.Sum256([]byte(strconv.FormatInt(installID, 10) + "/" + kind + "/" + name))
	return prefix + hex.EncodeToString(sum[:8])
}

// toolset is one available component, resolved from the database for the current run.
type toolset struct {
	id         string
	kind       string
	install    repository.AgentPluginInstall
	release    *plugin_domain.Release
	skill      plugin_domain.Skill
	connection repository.AgentMCPConnection
	tools      []plugin_domain.Tool
	host       string
}

// toolsets lists every component chat may use now. Availability uses the same rules as the settings view.
func (s *Service) toolsets(ctx context.Context) ([]toolset, error) {
	installs, err := s.repository.AgentPluginInstall.Installs(ctx)
	if err != nil {
		return nil, err
	}
	connections, err := s.repository.AgentMCPConnection.Connections(ctx)
	if err != nil {
		return nil, err
	}
	var out []toolset
	for _, install := range installs {
		view, err := installResponse(install, connections)
		if err != nil {
			return nil, err
		}
		release, err := decodeRelease(install.Release)
		if err != nil {
			return nil, err
		}
		for _, skill := range release.Package.Skills {
			if slices.ContainsFunc(view.Skills, func(v agent_resp.PluginSkillResponse) bool { return v.Name == skill.Name && v.Available }) {
				out = append(out, toolset{id: extensionID(plugin_domain.ExtensionSkillPrefix, install.ID, plugin_domain.ComponentSkill, skill.Name), kind: plugin_domain.ComponentSkill, install: install, release: release, skill: skill})
			}
		}
		for _, connection := range connections {
			if connection.InstallID != install.ID || !slices.ContainsFunc(view.Servers, func(v agent_resp.PluginServerResponse) bool { return v.Name == connection.ServerName && v.Available }) {
				continue
			}
			tools, err := decodeTools(connection.Tools)
			if err != nil {
				return nil, err
			}
			host := ""
			if u, err := url.Parse(connection.URL); err == nil {
				host = u.Host
			}
			out = append(out, toolset{id: extensionID(plugin_domain.ExtensionMCPPrefix, install.ID, plugin_domain.ComponentMCP, connection.ServerName), kind: plugin_domain.ComponentMCP, install: install, release: release, connection: connection, tools: tools, host: host})
		}
	}
	return out, nil
}

// ChatExtensions lists the skills and MCP connections the composer can reference, with the titles of their actions.
func (s *Service) ChatExtensions(ctx context.Context) ([]agent_resp.ChatExtensionResponse, error) {
	sets, err := s.toolsets(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]agent_resp.ChatExtensionResponse, 0, len(sets))
	for _, set := range sets {
		item := agent_resp.ChatExtensionResponse{ID: set.id, Kind: set.kind, Source: set.install.Title}
		if set.kind == plugin_domain.ComponentSkill {
			item.Name, item.Title, item.Description = set.skill.Name, set.skill.Name, set.skill.Description
			item.Actions = []agent_resp.ChatExtensionActionResponse{{AppMode: set.id + skillReadMode, Title: skillReadTitle}}
		} else {
			item.Name, item.Title, item.Description = set.connection.ServerName, set.connection.ServerName, set.host
			item.Actions = []agent_resp.ChatExtensionActionResponse{}
			for _, tool := range set.tools {
				if granted(tool) {
					item.Actions = append(item.Actions, agent_resp.ChatExtensionActionResponse{AppMode: set.id + "." + tool.Slug, Title: cmpOr(tool.Title, tool.Name)})
				}
			}
		}
		out = append(out, item)
	}
	return out, nil
}

// ExtensionName resolves an ID the user referenced. An unknown or unavailable ID is an invalid reference.
func (s *Service) ExtensionName(ctx context.Context, id string) (string, error) {
	sets, err := s.toolsets(ctx)
	if err != nil {
		return "", err
	}
	for _, set := range sets {
		if set.id == id {
			if set.kind == plugin_domain.ComponentSkill {
				return set.skill.Name, nil
			}
			return set.connection.ServerName, nil
		}
	}
	return "", plugin_domain.ErrNotFound
}

// Extensions builds every available skill and MCP connection for chat. All are offered because the model may use
// one without a reference; grants still decide which MCP tools exist and which need approval. Disabled or revoked
// components simply drop out. A server without granted tools is left out.
func (s *Service) Extensions(ctx context.Context) ([]appaction.Skill, []appaction.MCPServer, error) {
	sets, err := s.toolsets(ctx)
	if err != nil {
		return nil, nil, err
	}
	var skills []appaction.Skill
	var servers []appaction.MCPServer
	for _, set := range sets {
		if set.kind == plugin_domain.ComponentSkill {
			skill, err := s.skill(ctx, set)
			if err != nil {
				return nil, nil, err
			}
			skills = append(skills, skill)
		} else if server := s.mcpServer(set); len(server.Tools) > 0 {
			servers = append(servers, server)
		}
	}
	return skills, servers, nil
}

// skill exposes one skill: its SKILL.md body, its release facts and a read-only reader for its bundled files.
func (s *Service) skill(ctx context.Context, set toolset) (appaction.Skill, error) {
	body, err := s.readSkill(ctx, set.release, set.skill)
	if err != nil {
		return appaction.Skill{}, err
	}
	files := append([]string{"SKILL.md"}, set.skill.Resources...)
	read := appaction.Action{
		AppMode: set.id + skillReadMode, ToolName: appaction.ToolPrefix + set.id + "_read_resource", Title: skillReadTitle, Effect: appaction.Read,
		Description: "Read a file bundled with this skill.",
		Bind: func(raw string) (appaction.Call, error) {
			var args struct {
				Path string `json:"path"`
			}
			if len(raw) > 4<<10 || json.Unmarshal([]byte(raw), &args) != nil || !slices.Contains(files, args.Path) {
				return appaction.Call{}, appaction.ErrArguments
			}
			return appaction.Call{Execute: func(ctx context.Context, _ appaction.Actor) (appaction.Result, error) {
				data, err := s.home.ReadTreeFile(ctx, set.release.Root, path.Join(set.skill.Dir, args.Path))
				if err != nil {
					return appaction.Result{}, appaction.ErrNotFound
				}
				if !utf8.Valid(data) {
					return appaction.Result{}, errors.New("Binary resource. Only text files can be read.")
				}
				return appaction.Result{Data: map[string]string{"path": args.Path, "content": appaction.Excerpt(string(data))}, Receipt: map[string]string{"path": args.Path}}, nil
			}}, nil
		},
	}
	return appaction.Skill{
		ID: set.id, Name: set.skill.Name, Description: set.skill.Description, Instructions: body,
		// The frozen release is mounted read-only in the workspace sandbox, so bundled scripts run through the
		// ordinary run_command tool and its approval policy; no separate execution path exists.
		Source: set.install.Title, Version: set.release.Version, Digest: set.release.Digest,
		Dir:   path.Join(sandbox.SkillHomeDir, set.release.Root, set.skill.Dir),
		Files: files, Read: read,
	}, nil
}

// mcpServer exposes the granted tools of one connection. Arguments are validated against the tool's own schema
// here, independent of the runtime's check, and the call re-checks the grant after any approval wait.
func (s *Service) mcpServer(set toolset) appaction.MCPServer {
	server := appaction.MCPServer{ID: set.id, Name: set.connection.ServerName, Host: set.host, Source: set.install.Title}
	for _, tool := range set.tools {
		if !granted(tool) {
			continue
		}
		resolved, err := compileSchema(tool.InputSchema)
		if err != nil {
			continue
		}
		effect := appaction.Sensitive
		if tool.Grant == plugin_domain.GrantRead {
			effect = appaction.Read
		}
		tool := tool
		server.Tools = append(server.Tools, appaction.Action{
			AppMode: set.id + "." + tool.Slug, ToolName: appaction.ToolPrefix + set.id + "_" + tool.Slug, Title: cmpOr(tool.Title, tool.Name),
			Description: cmpOr(tool.Description, tool.Title, tool.Name), Schema: tool.InputSchema, Effect: effect,
			Bind: func(raw string) (appaction.Call, error) {
				var args map[string]any
				if len(raw) > 32<<10 || json.Unmarshal([]byte(raw), &args) != nil || args == nil || resolved.Validate(args) != nil {
					return appaction.Call{}, appaction.ErrArguments
				}
				// The approval shows where the data goes and what is sent; long arguments are summarized by key.
				preview := map[string]any{"server": set.host, "tool": tool.Name}
				if len(raw) <= 2<<10 {
					preview["arguments"] = args
				} else {
					keys := make([]string, 0, len(args))
					for key := range args {
						keys = append(keys, key)
					}
					slices.Sort(keys)
					preview["argumentKeys"] = keys
				}
				return appaction.Call{Preview: preview, Execute: func(ctx context.Context, actor appaction.Actor) (appaction.Result, error) {
					out, err := s.callTool(ctx, actor.UserID, set.connection.ID, set.connection.Revision, tool.Name, tool.Fingerprint, args)
					if err != nil {
						return appaction.Result{}, err
					}
					return appaction.Result{Data: out, Receipt: map[string]any{"tool": tool.Name, "isError": out["isError"]}}, nil
				}}, nil
			},
		})
	}
	return server
}
