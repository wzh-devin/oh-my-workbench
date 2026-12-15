package plugin

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path"
	"slices"
	"strings"
	"unicode/utf8"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	workbench_storage "github.com/devin/oh-my-workbench/api/internal/platform/workbench-storage"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/plugin/format"
)

// LocalSkills lists skills/ directories with the install that tracks each, if any.
func (s *Service) LocalSkills(ctx context.Context) ([]agent_resp.PluginLocalSkillResponse, error) {
	names, err := s.home.ListSkills(ctx)
	if err != nil {
		return nil, homeError(err)
	}
	installs, err := s.repository.AgentPluginInstall.Installs(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]agent_resp.PluginLocalSkillResponse, 0, len(names))
	for _, name := range names {
		item := agent_resp.PluginLocalSkillResponse{Name: name, Path: path.Join("skills", name)}
		for _, install := range installs {
			if install.Kind == plugin_domain.InstallLocalSkill && install.EntryName == name {
				id := install.ID
				item.InstallID = &id
			}
		}
		out = append(out, item)
	}
	return out, nil
}

// snapshotSkill freezes skills/<name> and parses it. Only a usable skill becomes a release.
func (s *Service) snapshotSkill(ctx context.Context, name string) (plugin_domain.Release, error) {
	tree, err := s.home.SnapshotSkill(ctx, name)
	if err != nil {
		return plugin_domain.Release{}, homeError(err)
	}
	pkg, err := s.localSkillPackage(ctx, name, tree)
	if err != nil {
		s.collect(ctx, tree.Root)
		return plugin_domain.Release{}, err
	}
	return plugin_domain.Release{
		Version: "local-" + tree.Digest[:8], Digest: tree.Digest, Root: tree.Root,
		Origin: plugin_domain.Origin{Format: plugin_domain.FormatSkill, Path: path.Join("skills", name)}, Package: pkg,
	}, nil
}

// localSkillPackage parses the frozen revision of local skill name into a one-skill package.
func (s *Service) localSkillPackage(ctx context.Context, name string, tree workbench_storage.Tree) (plugin_domain.Package, error) {
	data, err := s.home.ReadTreeFile(ctx, tree.Root, "SKILL.md")
	if err != nil {
		return plugin_domain.Package{}, homeError(err)
	}
	var resources []string
	for _, file := range tree.Files {
		if file.Path != "SKILL.md" {
			resources = append(resources, file.Path)
		}
	}
	skill, diags := format.ParseSkill(data, ".", plugin_domain.FormatSkill, resources)
	if skill.Status == plugin_domain.StatusBlocked {
		return plugin_domain.Package{}, fmt.Errorf("%w: skills/%s/SKILL.md %s", plugin_domain.ErrPackageInvalid, name, skill.Reason)
	}
	return plugin_domain.Package{
		Format: plugin_domain.FormatSkill, Name: name, Title: skill.Name, Description: skill.Description, Version: "local",
		Skills: []plugin_domain.Skill{skill}, Servers: []plugin_domain.Server{}, Diagnostics: append([]plugin_domain.Diagnostic{}, diags...),
	}, nil
}

// ImportSkill starts tracking skills/<name>. Chat reads the frozen revision, never the editable directory.
func (s *Service) ImportSkill(ctx context.Context, name string) (agent_resp.PluginInstallResponse, error) {
	if _, err := s.repository.AgentPluginInstall.FindInstall(ctx, plugin_domain.InstallLocalSkill, sourceLocal, name); err == nil {
		return agent_resp.PluginInstallResponse{}, plugin_domain.ErrSkillExists
	}
	release, err := s.snapshotSkill(ctx, name)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	states := map[string]plugin_domain.ComponentState{plugin_domain.Key(plugin_domain.ComponentSkill, release.Package.Skills[0].Name): {Enabled: true}}
	record, err := s.switchRelease(ctx, plugin_domain.InstallLocalSkill, sourceLocal, nil, name, release, states, nil)
	if err != nil {
		s.collect(ctx, release.Root)
		return agent_resp.PluginInstallResponse{}, err
	}
	return s.InstallDetail(ctx, record.ID)
}

// Reload freezes the current skills/<name> content. Unchanged content keeps the active revision; invalid
// content keeps it too and reports the error, so a broken edit never replaces a working skill.
func (s *Service) Reload(ctx context.Context, id int64, version int) (agent_resp.PluginReloadResponse, error) {
	record, err := s.repository.AgentPluginInstall.Install(ctx, id)
	if err != nil {
		return agent_resp.PluginReloadResponse{}, err
	}
	if record.Kind != plugin_domain.InstallLocalSkill {
		return agent_resp.PluginReloadResponse{}, fmt.Errorf("%w: 市场安装的包是只读的，请复制到我的技能后修改", plugin_domain.ErrInvalid)
	}
	if record.Version != version {
		return agent_resp.PluginReloadResponse{}, plugin_domain.ErrConflict
	}
	current, err := decodeRelease(record.Release)
	if err != nil {
		return agent_resp.PluginReloadResponse{}, err
	}
	release, err := s.snapshotSkill(ctx, record.EntryName)
	if err != nil {
		return agent_resp.PluginReloadResponse{}, err
	}
	changed := release.Digest != current.Digest
	// Same files can still parse differently after a parser upgrade, so a changed parse result is also applied.
	before, err := json.Marshal(current.Package)
	if err != nil {
		return agent_resp.PluginReloadResponse{}, err
	}
	after, err := json.Marshal(release.Package)
	if err != nil {
		return agent_resp.PluginReloadResponse{}, err
	}
	if changed || !bytes.Equal(before, after) {
		states, err := decodeComponents(record.Components)
		if err != nil {
			return agent_resp.PluginReloadResponse{}, err
		}
		// The skill name inside SKILL.md may have changed; the enabled state follows the directory.
		enabled := slices.ContainsFunc(componentKeys(current.Package), func(key string) bool { return states[key].Enabled })
		next := map[string]plugin_domain.ComponentState{plugin_domain.Key(plugin_domain.ComponentSkill, release.Package.Skills[0].Name): {Enabled: enabled}}
		if _, err := s.switchRelease(ctx, record.Kind, record.SourceKey, nil, record.EntryName, release, next, &record); err != nil {
			s.collect(ctx, release.Root)
			return agent_resp.PluginReloadResponse{}, err
		}
	}
	detail, err := s.InstallDetail(ctx, id)
	return agent_resp.PluginReloadResponse{Changed: changed, Install: detail}, err
}

// Fork copies one packaged skill into a new editable skills/<name> directory and tracks it.
func (s *Service) Fork(ctx context.Context, id int64, skillName, name string) (agent_resp.PluginInstallResponse, error) {
	if !packageNameOK(name) {
		return agent_resp.PluginInstallResponse{}, plugin_domain.ErrInvalid
	}
	record, err := s.repository.AgentPluginInstall.Install(ctx, id)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	release, err := decodeRelease(record.Release)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	index := slices.IndexFunc(release.Package.Skills, func(skill plugin_domain.Skill) bool { return skill.Name == skillName })
	if index < 0 || release.Root == "" {
		return agent_resp.PluginInstallResponse{}, plugin_domain.ErrNotFound
	}
	if err := s.home.ForkSkill(ctx, name, release.Root, release.Package.Skills[index].Dir); err != nil {
		if err = homeError(err); err == plugin_domain.ErrConflict {
			err = plugin_domain.ErrSkillExists
		}
		return agent_resp.PluginInstallResponse{}, err
	}
	return s.ImportSkill(ctx, name)
}

// DeleteSkillFiles removes skills/<name> from disk. A tracked skill must be removed from the list first.
func (s *Service) DeleteSkillFiles(ctx context.Context, name string) error {
	if !packageNameOK(name) {
		return plugin_domain.ErrInvalid
	}
	if _, err := s.repository.AgentPluginInstall.FindInstall(ctx, plugin_domain.InstallLocalSkill, sourceLocal, name); err == nil {
		return fmt.Errorf("%w: 请先从技能列表移除该技能", plugin_domain.ErrConflict)
	}
	return homeError(s.home.DeleteSkill(ctx, name))
}

// packageNameOK checks a directory name chosen by the user.
func packageNameOK(name string) bool { return slug(name) == name }

// readSkill loads the instructions of one installed skill.
func (s *Service) readSkill(ctx context.Context, release *plugin_domain.Release, skill plugin_domain.Skill) (string, error) {
	// Release roots are content-addressed and frozen, so a body read once stays valid; every chat run lists all skills.
	key := path.Join(release.Root, skill.Dir)
	if body, ok := s.skillBodies.Load(key); ok {
		return body.(string), nil
	}
	data, err := s.home.ReadTreeFile(ctx, release.Root, path.Join(skill.Dir, "SKILL.md"))
	if err != nil {
		return "", homeError(err)
	}
	body, err := format.SkillBody(data)
	if err == nil {
		s.skillBodies.Store(key, body)
	}
	return body, err
}

// SkillContent returns a skill's instructions for the detail view.
func (s *Service) SkillContent(ctx context.Context, id int64, name string) (agent_resp.PluginSkillContentResponse, error) {
	record, err := s.repository.AgentPluginInstall.Install(ctx, id)
	if err != nil {
		return agent_resp.PluginSkillContentResponse{}, err
	}
	release, err := decodeRelease(record.Release)
	if err != nil {
		return agent_resp.PluginSkillContentResponse{}, err
	}
	index := slices.IndexFunc(release.Package.Skills, func(skill plugin_domain.Skill) bool { return skill.Name == name })
	if index < 0 {
		return agent_resp.PluginSkillContentResponse{}, plugin_domain.ErrNotFound
	}
	skill := release.Package.Skills[index]
	body, err := s.readSkill(ctx, release, skill)
	return agent_resp.PluginSkillContentResponse{Name: skill.Name, Body: body, Resources: append([]string{}, skill.Resources...)}, err
}

// Installs lists every install with computed availability.
func (s *Service) Installs(ctx context.Context) ([]agent_resp.PluginInstallResponse, error) {
	records, err := s.repository.AgentPluginInstall.Installs(ctx)
	if err != nil {
		return nil, err
	}
	connections, err := s.repository.AgentMCPConnection.Connections(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]agent_resp.PluginInstallResponse, 0, len(records))
	for _, record := range records {
		view, err := installResponse(record, connections)
		if err != nil {
			return nil, err
		}
		out = append(out, view)
	}
	return out, nil
}

// InstallDetail reads one install with its connections.
func (s *Service) InstallDetail(ctx context.Context, id int64) (agent_resp.PluginInstallResponse, error) {
	record, err := s.repository.AgentPluginInstall.Install(ctx, id)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	connections, err := s.repository.AgentMCPConnection.Connections(ctx, id)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	return installResponse(record, connections)
}

// connectionUsable reports whether chat may call at least one tool of the connection right now.
func connectionUsable(record repository.AgentMCPConnection, tools []plugin_domain.Tool) bool {
	if record.Status != plugin_domain.ConnectionReady || (record.Auth == plugin_domain.AuthBearer && len(record.Credential) == 0) {
		return false
	}
	return slices.ContainsFunc(tools, granted)
}

// granted reports whether a tool's grant still matches its current definition.
func granted(tool plugin_domain.Tool) bool {
	return tool.Grant != plugin_domain.GrantNone && tool.GrantedFingerprint == tool.Fingerprint
}

// installResponse computes the view. Install choice, component status, connection health and grants each keep
// their own state; availability is derived from all of them and never stored.
func installResponse(record repository.AgentPluginInstall, connections []repository.AgentMCPConnection) (agent_resp.PluginInstallResponse, error) {
	release, err := decodeRelease(record.Release)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	previous, err := decodeRelease(record.PreviousRelease)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	states, err := decodeComponents(record.Components)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	out := agent_resp.PluginInstallResponse{
		ID: record.ID, Kind: record.Kind, Entry: record.EntryName, Title: record.Title, Description: release.Package.Description, SourceID: record.SourceID,
		Enabled: record.Enabled, Version: record.Version, Release: release.Version, Digest: release.Digest, Path: cmpOr(release.Origin.Path, release.Root),
		Origin: release.Origin, Diagnostics: release.Package.Diagnostics, UpdatedAt: record.UpdatedAt,
		Skills: []agent_resp.PluginSkillResponse{}, Servers: []agent_resp.PluginServerResponse{},
	}
	if record.Kind == plugin_domain.InstallPackage {
		out.Path = release.Root
	}
	if previous != nil {
		out.PreviousRelease = previous.Version
	}
	available := map[string]bool{}
	enabled, usable := 0, 0
	for _, server := range release.Package.Servers {
		key := plugin_domain.Key(plugin_domain.ComponentMCP, server.Name)
		view := agent_resp.PluginServerResponse{Key: key, Name: server.Name, URL: server.URL, Auth: server.Auth, Status: server.Status, Reason: server.Reason, Enabled: states[key].Enabled}
		for _, connection := range connections {
			if connection.InstallID != record.ID || connection.ServerName != server.Name {
				continue
			}
			conn, tools, err := connectionResponse(connection)
			if err != nil {
				return out, err
			}
			view.Connection = &conn
			view.Available = record.Enabled && view.Enabled && selectable(server.Status) && connectionUsable(connection, tools)
		}
		available[server.Name] = view.Available
		out.Servers = append(out.Servers, view)
	}
	for _, skill := range release.Package.Skills {
		key := plugin_domain.Key(plugin_domain.ComponentSkill, skill.Name)
		view := agent_resp.PluginSkillResponse{
			Key: key, Name: skill.Name, Description: skill.Description, Status: skill.Status, Reason: skill.Reason, Enabled: states[key].Enabled,
			Resources: len(skill.Resources), Dir: skill.Dir,
		}
		view.Available = record.Enabled && view.Enabled && skill.Status == plugin_domain.StatusReady &&
			!slices.ContainsFunc(skill.RequiresMCP, func(server string) bool { return !available[server] })
		out.Skills = append(out.Skills, view)
	}
	for _, skill := range out.Skills {
		if skill.Enabled {
			enabled++
			if skill.Available {
				usable++
			}
		}
	}
	for _, server := range out.Servers {
		if server.Enabled {
			enabled++
			if server.Available {
				usable++
			}
		}
	}
	switch {
	case !record.Enabled || enabled == 0:
		out.Availability = "disabled"
	case usable == enabled:
		out.Availability = "available"
	case usable > 0:
		out.Availability = "partial"
	default:
		out.Availability = "needs_setup"
	}
	return out, nil
}

// connectionResponse projects a connection without its secret.
func connectionResponse(record repository.AgentMCPConnection) (agent_resp.PluginConnectionResponse, []plugin_domain.Tool, error) {
	tools, err := decodeTools(record.Tools)
	if err != nil {
		return agent_resp.PluginConnectionResponse{}, nil, err
	}
	out := agent_resp.PluginConnectionResponse{
		ID: record.ID, Version: record.Version, URL: record.URL, Auth: record.Auth, HasCredential: len(record.Credential) > 0,
		Status: record.Status, LastError: record.LastError, CheckedAt: record.CheckedAt, Tools: []agent_resp.PluginToolResponse{},
	}
	for _, tool := range tools {
		out.Tools = append(out.Tools, agent_resp.PluginToolResponse{
			Name: tool.Name, Title: tool.Title, Description: tool.Description, ReadOnlyHint: tool.ReadOnlyHint,
			Grant: tool.Grant, Changed: tool.Grant != plugin_domain.GrantNone && tool.GrantedFingerprint != tool.Fingerprint,
		})
	}
	return out, tools, nil
}

// trimText bounds free text from third parties before it reaches views or the model.
func trimText(value string, limit int) string {
	value = strings.TrimSpace(value)
	if len(value) <= limit {
		return value
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(value[cut]) {
		cut--
	}
	return value[:cut] + "…"
}
