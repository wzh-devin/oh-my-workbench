package plugin

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	workbench_storage "github.com/devin/oh-my-workbench/api/internal/platform/workbench-storage"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/plugin/format"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// previewTTL bounds how long a staged package waits for confirmation.
const previewTTL = 15 * time.Minute

// Internal source keys. Catalog installs use the source ID.
const (
	sourceUpload = "upload"
	sourceLocal  = "local"
	sourceManual = "manual"
)

var (
	versionPattern = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z.-]{0,40}$`)
	slugPattern    = regexp.MustCompile(`[^a-z0-9._-]+`)
)

// preview is a confirmed-nothing-yet install plan held in memory. Its staged files live in cache/staging.
type preview struct {
	id        string
	expiresAt time.Time
	kind      string
	sourceKey string
	sourceID  *int64
	sourceDir string
	entry     string
	origin    plugin_domain.Origin
	pkg       plugin_domain.Package
	tree      workbench_storage.Tree
	existing  *repository.AgentPluginInstall
}

// slug turns a repository or name into one directory-safe path segment.
func slug(value string) string {
	s := strings.Trim(slugPattern.ReplaceAllString(strings.ToLower(value), "-"), "-._")
	if len(s) > 64 {
		s = strings.TrimRight(s[:64], "-._")
	}
	return cmpOr(s, "package")
}

// decodeRelease reads a stored release. A corrupt row is an error, not an empty release.
func decodeRelease(raw json.RawMessage) (*plugin_domain.Release, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var release plugin_domain.Release
	if err := json.Unmarshal(raw, &release); err != nil {
		return nil, fmt.Errorf("plugin: corrupt release: %w", err)
	}
	return &release, nil
}

// decodeComponents reads the stored component states.
func decodeComponents(raw json.RawMessage) (map[string]plugin_domain.ComponentState, error) {
	states := map[string]plugin_domain.ComponentState{}
	if err := json.Unmarshal(raw, &states); err != nil {
		return nil, fmt.Errorf("plugin: corrupt component state: %w", err)
	}
	return states, nil
}

// selectable reports whether a component may be installed now. Unsupported and blocked ones stay visible only.
func selectable(status string) bool {
	return status == plugin_domain.StatusReady || status == plugin_domain.StatusNeedsSetup
}

// componentKeys lists all component keys of a package.
func componentKeys(pkg plugin_domain.Package) []string {
	var keys []string
	for _, skill := range pkg.Skills {
		keys = append(keys, plugin_domain.Key(plugin_domain.ComponentSkill, skill.Name))
	}
	for _, server := range pkg.Servers {
		keys = append(keys, plugin_domain.Key(plugin_domain.ComponentMCP, server.Name))
	}
	return keys
}

// Preview resolves exactly one origin to a pinned, staged package and returns the plan to confirm.
func (s *Service) Preview(ctx context.Context, userID int64, input agent_req.PluginPreviewRequest) (agent_resp.PluginPreviewResponse, error) {
	origins := 0
	for _, set := range []bool{input.SourceID != 0, input.URL != "", input.MCP != nil, input.MCPConfig != "", input.InstallID != 0} {
		if set {
			origins++
		}
	}
	if origins != 1 {
		return agent_resp.PluginPreviewResponse{}, plugin_domain.ErrInvalid
	}
	switch {
	case input.MCP != nil || input.MCPConfig != "":
		return s.previewConnection(ctx, input)
	case input.InstallID != 0:
		install, err := s.repository.AgentPluginInstall.Install(ctx, input.InstallID)
		if err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
		release, err := decodeRelease(install.Release)
		if err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
		switch {
		case install.Kind != plugin_domain.InstallPackage || install.SourceKey == sourceUpload:
			return agent_resp.PluginPreviewResponse{}, fmt.Errorf("%w: 该安装没有可更新的远端来源，请重新上传或重新加载", plugin_domain.ErrInvalid)
		case install.SourceID != nil:
			return s.Preview(ctx, userID, agent_req.PluginPreviewRequest{SourceID: *install.SourceID, Entry: install.EntryName})
		default:
			dir := release.Origin.Path
			return s.previewGitHub(ctx, userID, release.Origin.Repo, release.Origin.Ref, dir, release.Origin.Format, nil, "")
		}
	case input.SourceID != 0:
		source, err := s.repository.AgentPluginSource.Source(ctx, input.SourceID)
		if err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
		entries, err := sourceEntries(source)
		if err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
		index := slices.IndexFunc(entries, func(e catalogEntry) bool { return e.Name == input.Entry })
		if index < 0 {
			return agent_resp.PluginPreviewResponse{}, plugin_domain.ErrNotFound
		}
		entry := entries[index]
		if entry.Status != plugin_domain.StatusReady {
			return agent_resp.PluginPreviewResponse{}, fmt.Errorf("%w: %s", plugin_domain.ErrInvalid, entry.Reason)
		}
		commit := entry.Commit
		if commit == "" {
			if commit, err = s.resolveCommit(ctx, userID, entry.Repo, entry.Ref); err != nil {
				return agent_resp.PluginPreviewResponse{}, err
			}
		}
		snap, err := s.fetchGitHub(ctx, userID, entry.Repo, commit, entry.Path)
		if err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
		defer snap.Close()
		var raw json.RawMessage
		if source.Format == plugin_domain.FormatClaude {
			raw = entry.Raw
		}
		pkg, err := format.ParsePackage(snap.FS(), format.Options{Format: source.Format, Entry: raw})
		if err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
		// The listing name is the stable identity; the manifest name may differ and is kept for display.
		id := source.ID
		p := &preview{
			kind: plugin_domain.InstallPackage, sourceKey: strconv.FormatInt(source.ID, 10), sourceID: &id, sourceDir: slug(source.Repo),
			entry: entry.Name, pkg: pkg,
			origin: plugin_domain.Origin{Format: source.Format, Repo: entry.Repo, Ref: entry.Ref, Commit: commit, Path: entry.Path},
		}
		return s.stage(ctx, p, snap, entry.SHA256)
	default:
		repo, ref, dir, err := ParseGitHubURL(input.URL)
		if err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
		return s.previewGitHub(ctx, userID, repo, cmpOr(input.Ref, ref), dir, input.Format, nil, "")
	}
}

// previewGitHub stages a package addressed directly by repository, ref and subdirectory.
func (s *Service) previewGitHub(ctx context.Context, userID int64, repo, ref, dir, formatName string, raw json.RawMessage, digest string) (agent_resp.PluginPreviewResponse, error) {
	commit, err := s.resolveCommit(ctx, userID, repo, ref)
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, err
	}
	snap, err := s.fetchGitHub(ctx, userID, repo, commit, dir)
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, err
	}
	defer snap.Close()
	pkg, err := format.ParsePackage(snap.FS(), format.Options{Format: formatName, Entry: raw})
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, err
	}
	p := &preview{
		kind: plugin_domain.InstallPackage, sourceKey: "github:" + strings.ToLower(repo), sourceDir: slug("github-" + repo), entry: pkg.Name, pkg: pkg,
		origin: plugin_domain.Origin{Format: pkg.Format, Repo: repo, Ref: ref, Commit: commit, Path: dir},
	}
	return s.stage(ctx, p, snap, digest)
}

// PreviewUpload stages an uploaded ZIP package or skill.
func (s *Service) PreviewUpload(ctx context.Context, name string, data []byte, formatName string) (agent_resp.PluginPreviewResponse, error) {
	snap, err := unzip(data)
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, err
	}
	defer snap.Close()
	pkg, err := format.ParsePackage(snap.FS(), format.Options{Format: formatName})
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, err
	}
	p := &preview{
		kind: plugin_domain.InstallPackage, sourceKey: sourceUpload, sourceDir: sourceUpload, entry: pkg.Name, pkg: pkg,
		origin: plugin_domain.Origin{Format: pkg.Format, Upload: path.Base(name)},
	}
	return s.stage(ctx, p, snap, "")
}

// previewConnection plans a manual MCP connection. It has no files; the plan is the normalized server.
func (s *Service) previewConnection(ctx context.Context, input agent_req.PluginPreviewRequest) (agent_resp.PluginPreviewResponse, error) {
	config := []byte(input.MCPConfig)
	if input.MCP != nil {
		server := map[string]any{"type": "http", "url": input.MCP.URL}
		if input.MCP.Auth == plugin_domain.AuthBearer {
			server["headers"] = map[string]string{"Authorization": "Bearer ${TOKEN}"}
		}
		var err error
		if config, err = json.Marshal(map[string]any{"mcpServers": map[string]any{input.MCP.Name: server}}); err != nil {
			return agent_resp.PluginPreviewResponse{}, err
		}
	}
	servers, diags, err := format.ParseMCPConfig(config, "mcp.json")
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, err
	}
	if len(servers) != 1 {
		return agent_resp.PluginPreviewResponse{}, fmt.Errorf("%w: 一次添加一个 MCP 服务", plugin_domain.ErrInvalid)
	}
	pkg := plugin_domain.Package{
		Format: plugin_domain.FormatManual, Name: slug(servers[0].Name), Title: servers[0].Name, Version: "manual",
		Skills: []plugin_domain.Skill{}, Servers: servers, Diagnostics: append([]plugin_domain.Diagnostic{}, diags...),
	}
	p := &preview{kind: plugin_domain.InstallConnection, sourceKey: sourceManual, entry: pkg.Name, pkg: pkg, origin: plugin_domain.Origin{Format: plugin_domain.FormatManual}}
	return s.remember(ctx, p)
}

// stage uploads the snapshot to cache/staging and checks the declared digest against the storage-computed one.
func (s *Service) stage(ctx context.Context, p *preview, snap *snapshot, declared string) (agent_resp.PluginPreviewResponse, error) {
	if !versionPattern.MatchString(p.pkg.Version) {
		p.pkg.Version = "0.0.0"
	}
	archive, err := snap.tarball()
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, err
	}
	p.id = "pv_" + strings.ToLower(rand.Text())
	tree, err := s.home.Stage(ctx, p.id, archive)
	if err != nil {
		return agent_resp.PluginPreviewResponse{}, homeError(err)
	}
	if declared != "" && declared != tree.Digest {
		_ = s.home.DropStaging(ctx, p.id)
		return agent_resp.PluginPreviewResponse{}, plugin_domain.ErrDigestMismatch
	}
	p.tree = tree
	return s.remember(ctx, p)
}

// remember stores the preview, finds an existing install with the same identity and expires stale previews.
func (s *Service) remember(ctx context.Context, p *preview) (agent_resp.PluginPreviewResponse, error) {
	if p.id == "" {
		p.id = "pv_" + strings.ToLower(rand.Text())
	}
	existing, err := s.repository.AgentPluginInstall.FindInstall(ctx, p.kind, p.sourceKey, p.entry)
	switch {
	case err == nil:
		p.existing = &existing
	case err != plugin_domain.ErrNotFound:
		return agent_resp.PluginPreviewResponse{}, err
	}
	p.expiresAt = time.Now().Add(previewTTL)
	var expired []string
	s.mu.Lock()
	for id, old := range s.previews {
		if time.Now().After(old.expiresAt) {
			delete(s.previews, id)
			expired = append(expired, id)
		}
	}
	s.previews[p.id] = p
	s.mu.Unlock()
	for _, id := range expired {
		if err := s.home.DropStaging(ctx, id); err != nil {
			slog.Warn("plugin: failed to drop expired staging", "preview", id, "error", err)
		}
	}
	return s.previewResponse(p)
}

// previewResponse lists components with default selections. On update, new components start unselected.
func (s *Service) previewResponse(p *preview) (agent_resp.PluginPreviewResponse, error) {
	out := agent_resp.PluginPreviewResponse{
		PreviewID: p.id, ExpiresAt: p.expiresAt, Kind: p.kind, Name: p.entry, Title: cmpOr(p.pkg.Title, p.pkg.Name), Description: p.pkg.Description,
		Version: p.pkg.Version, Digest: p.tree.Digest, Origin: p.origin, Files: len(p.tree.Files), Diagnostics: p.pkg.Diagnostics,
		ContentChanged: true,
	}
	var states map[string]plugin_domain.ComponentState
	var current *plugin_domain.Release
	if p.existing != nil {
		var err error
		if current, err = decodeRelease(p.existing.Release); err != nil {
			return out, err
		}
		if states, err = decodeComponents(p.existing.Components); err != nil {
			return out, err
		}
		out.InstallID, out.CurrentVersion = &p.existing.ID, current.Version
		out.ContentChanged = current.Digest != p.tree.Digest || p.kind == plugin_domain.InstallConnection
	}
	choose := func(key, status string) (bool, string) {
		if !selectable(status) {
			return false, ""
		}
		if states == nil {
			return true, ""
		}
		state, known := states[key]
		if !known {
			return false, "added"
		}
		return state.Enabled, ""
	}
	for _, skill := range p.pkg.Skills {
		key := plugin_domain.Key(plugin_domain.ComponentSkill, skill.Name)
		selected, change := choose(key, skill.Status)
		out.Components = append(out.Components, agent_resp.PluginPreviewComponentResponse{
			Key: key, Kind: plugin_domain.ComponentSkill, Name: skill.Name, Description: skill.Description, Status: skill.Status, Reason: skill.Reason,
			RequiresMCP: skill.RequiresMCP, Selected: selected, Change: change,
		})
	}
	for _, server := range p.pkg.Servers {
		key := plugin_domain.Key(plugin_domain.ComponentMCP, server.Name)
		selected, change := choose(key, server.Status)
		host := ""
		if u, err := url.Parse(server.URL); err == nil {
			host = u.Host
		}
		out.Components = append(out.Components, agent_resp.PluginPreviewComponentResponse{
			Key: key, Kind: plugin_domain.ComponentMCP, Name: server.Name, Status: server.Status, Reason: server.Reason, Host: host, Auth: server.Auth,
			Selected: selected, Change: change,
		})
	}
	if current != nil {
		next := componentKeys(p.pkg)
		for _, key := range componentKeys(current.Package) {
			if !slices.Contains(next, key) {
				kind, name, _ := strings.Cut(key, "/")
				out.Components = append(out.Components, agent_resp.PluginPreviewComponentResponse{Key: key, Kind: kind, Name: name, Status: plugin_domain.StatusBlocked, Change: "removed"})
			}
		}
	}
	out.Installable = slices.ContainsFunc(out.Components, func(c agent_resp.PluginPreviewComponentResponse) bool { return selectable(c.Status) })
	if out.Components == nil {
		out.Components = []agent_resp.PluginPreviewComponentResponse{}
	}
	return out, nil
}

// DiscardPreview drops a preview and its staged files.
func (s *Service) DiscardPreview(ctx context.Context, id string) error {
	s.mu.Lock()
	_, ok := s.previews[id]
	delete(s.previews, id)
	s.mu.Unlock()
	if !ok {
		return nil
	}
	return homeError(s.home.DropStaging(ctx, id))
}

// Install confirms a preview: publish the staged tree, then switch the install pointer in one short transaction.
// A repeated confirmation of the same preview returns the install it already produced.
func (s *Service) Install(ctx context.Context, input agent_req.PluginInstallRequest) (agent_resp.PluginInstallResponse, error) {
	s.mu.Lock()
	if id, done := s.consumed[input.PreviewID]; done {
		s.mu.Unlock()
		return s.InstallDetail(ctx, id)
	}
	p, ok := s.previews[input.PreviewID]
	if ok {
		delete(s.previews, input.PreviewID)
	}
	s.mu.Unlock()
	if !ok || time.Now().After(p.expiresAt) {
		return agent_resp.PluginInstallResponse{}, plugin_domain.ErrPreviewExpired
	}
	install, err := s.commit(ctx, p, input.Components)
	if err != nil {
		// A failed confirmation keeps the preview so the user can adjust the selection and retry.
		s.mu.Lock()
		s.previews[p.id] = p
		s.mu.Unlock()
		return agent_resp.PluginInstallResponse{}, err
	}
	s.mu.Lock()
	s.consumed[input.PreviewID] = install.ID
	s.mu.Unlock()
	return s.InstallDetail(ctx, install.ID)
}

// checkSelection validates selected keys and that every selected skill's required servers are selected too.
func checkSelection(pkg plugin_domain.Package, keys []string) (map[string]plugin_domain.ComponentState, error) {
	states := map[string]plugin_domain.ComponentState{}
	for _, key := range componentKeys(pkg) {
		states[key] = plugin_domain.ComponentState{}
	}
	for _, key := range keys {
		kind, name, _ := strings.Cut(key, "/")
		status := ""
		for _, skill := range pkg.Skills {
			if kind == plugin_domain.ComponentSkill && skill.Name == name {
				status = skill.Status
			}
		}
		for _, server := range pkg.Servers {
			if kind == plugin_domain.ComponentMCP && server.Name == name {
				status = server.Status
			}
		}
		if !selectable(status) {
			return nil, fmt.Errorf("%w: 组件 %s 不可安装", plugin_domain.ErrInvalid, key)
		}
		states[key] = plugin_domain.ComponentState{Enabled: true}
	}
	if len(keys) == 0 {
		return nil, plugin_domain.ErrNothingToInstall
	}
	for _, skill := range pkg.Skills {
		if !states[plugin_domain.Key(plugin_domain.ComponentSkill, skill.Name)].Enabled {
			continue
		}
		for _, server := range skill.RequiresMCP {
			if !states[plugin_domain.Key(plugin_domain.ComponentMCP, server)].Enabled {
				return nil, fmt.Errorf("%w: 技能 %s 依赖 MCP 服务 %s，请一并选择", plugin_domain.ErrInvalid, skill.Name, server)
			}
		}
	}
	return states, nil
}

// commit publishes the preview's files and writes the install. Files are published before the database
// switches to them; a crash in between leaves an unreferenced tree, never a pointer to missing files.
func (s *Service) commit(ctx context.Context, p *preview, keys []string) (repository.AgentPluginInstall, error) {
	states, err := checkSelection(p.pkg, keys)
	if err != nil {
		return repository.AgentPluginInstall{}, err
	}
	release := plugin_domain.Release{Version: p.pkg.Version, Origin: p.origin, Package: p.pkg}
	if p.kind == plugin_domain.InstallPackage {
		target := path.Join("plugins", p.sourceDir, slug(p.entry), slug(p.pkg.Version)+"+"+p.tree.Digest[:8])
		tree, err := s.home.Publish(ctx, p.id, target, p.tree.Digest)
		if err != nil {
			return repository.AgentPluginInstall{}, homeError(err)
		}
		release.Digest, release.Root = tree.Digest, tree.Root
	}
	return s.switchRelease(ctx, p.kind, p.sourceKey, p.sourceID, p.entry, release, states, p.existing)
}

// switchRelease makes release the active one, keeping the replaced release for rollback,
// and reconciles MCP connections with the selected servers.
func (s *Service) switchRelease(ctx context.Context, kind, sourceKey string, sourceID *int64, entry string, release plugin_domain.Release, states map[string]plugin_domain.ComponentState, existing *repository.AgentPluginInstall) (repository.AgentPluginInstall, error) {
	// Every release written here was just parsed by this binary.
	release.Parser = format.ParserRevision
	encoded, err := json.Marshal(release)
	if err != nil {
		return repository.AgentPluginInstall{}, err
	}
	components, err := json.Marshal(states)
	if err != nil {
		return repository.AgentPluginInstall{}, err
	}
	var record repository.AgentPluginInstall
	var orphaned []string
	now := time.Now()
	err = s.repository.AgentPluginInstall.Write(ctx, func(tx *repository.Store) error {
		if existing == nil {
			record = repository.AgentPluginInstall{
				ID: idgen.Next(), Kind: kind, SourceKey: sourceKey, SourceID: sourceID, EntryName: entry, Title: cmpOr(release.Package.Title, entry),
				Release: encoded, Components: components, Enabled: true, Version: 1, CreatedAt: now, UpdatedAt: now,
			}
			if err := tx.AgentPluginInstall.CreateInstall(ctx, &record); err != nil {
				return err
			}
		} else {
			locked, err := tx.AgentPluginInstall.LockInstall(ctx, existing.ID)
			if err != nil {
				return err
			}
			if locked.Version != existing.Version {
				return plugin_domain.ErrConflict
			}
			old, err := decodeRelease(locked.PreviousRelease)
			if err != nil {
				return err
			}
			current, err := decodeRelease(locked.Release)
			if err != nil {
				return err
			}
			// Re-confirming identical content must not push the only other version out of rollback reach.
			if current.Digest != release.Digest || kind == plugin_domain.InstallConnection {
				if old != nil {
					orphaned = append(orphaned, old.Root)
				}
				locked.PreviousRelease = locked.Release
			}
			record = locked
			record.Release, record.Components, record.Title, record.SourceID, record.UpdatedAt = encoded, components, cmpOr(release.Package.Title, entry), sourceID, now
			if err := tx.AgentPluginInstall.UpdateInstall(ctx, &record); err != nil {
				return err
			}
		}
		return s.reconcileConnections(ctx, tx, record.ID, release.Package, states)
	})
	if err != nil {
		return repository.AgentPluginInstall{}, err
	}
	s.collect(ctx, orphaned...)
	return record, nil
}

// reconcileConnections keeps one connection per selected server. A changed endpoint drops the secret and grants,
// because a token issued for one host must never be sent to another.
func (s *Service) reconcileConnections(ctx context.Context, tx *repository.Store, installID int64, pkg plugin_domain.Package, states map[string]plugin_domain.ComponentState) error {
	existing, err := tx.AgentMCPConnection.Connections(ctx, installID)
	if err != nil {
		return err
	}
	now := time.Now()
	for _, server := range pkg.Servers {
		if !states[plugin_domain.Key(plugin_domain.ComponentMCP, server.Name)].Enabled {
			continue
		}
		index := slices.IndexFunc(existing, func(c repository.AgentMCPConnection) bool { return c.ServerName == server.Name })
		if index < 0 {
			record := repository.AgentMCPConnection{
				ID: idgen.Next(), InstallID: installID, ServerName: server.Name, URL: server.URL, Auth: server.Auth, Revision: 1,
				Tools: json.RawMessage("[]"), Status: plugin_domain.ConnectionUntested, Version: 1, CreatedAt: now, UpdatedAt: now,
			}
			if err := tx.AgentMCPConnection.CreateConnection(ctx, &record); err != nil {
				return err
			}
			continue
		}
		record := existing[index]
		if record.URL != server.URL || record.Auth != server.Auth {
			record.URL, record.Auth, record.Credential, record.Tools = server.URL, server.Auth, nil, json.RawMessage("[]")
			record.Status, record.LastError, record.CheckedAt, record.Revision, record.UpdatedAt = plugin_domain.ConnectionUntested, "", nil, record.Revision+1, now
			if err := tx.AgentMCPConnection.UpdateConnection(ctx, &record); err != nil {
				return err
			}
		}
	}
	// Servers the package no longer declares lose their connection and secret.
	for _, record := range existing {
		if !slices.ContainsFunc(pkg.Servers, func(server plugin_domain.Server) bool { return server.Name == record.ServerName }) {
			if err := tx.AgentMCPConnection.DeleteConnection(ctx, record.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

// collect deletes trees no install references any more. Failures leave garbage, never a broken install, so they are logged.
func (s *Service) collect(ctx context.Context, roots ...string) {
	roots = slices.DeleteFunc(roots, func(root string) bool { return root == "" })
	if len(roots) == 0 {
		return
	}
	installs, err := s.repository.AgentPluginInstall.Installs(ctx)
	if err != nil {
		slog.Warn("plugin: skipped tree collection", "error", err)
		return
	}
	used := map[string]bool{}
	for _, install := range installs {
		for _, raw := range []json.RawMessage{install.Release, install.PreviousRelease} {
			if release, err := decodeRelease(raw); err == nil && release != nil {
				used[release.Root] = true
			}
		}
	}
	for _, root := range roots {
		if !used[root] {
			if err := s.home.DeleteTree(ctx, root); err != nil {
				slog.Warn("plugin: failed to delete unreferenced tree", "root", root, "error", err)
			}
		}
	}
}

// Configure toggles an install and its components. Enabling a skill requires its servers to be enabled too.
func (s *Service) Configure(ctx context.Context, id int64, input agent_req.PluginConfigureRequest) (agent_resp.PluginInstallResponse, error) {
	err := s.repository.AgentPluginInstall.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentPluginInstall.LockInstall(ctx, id)
		if err != nil {
			return err
		}
		if record.Version != input.Version {
			return plugin_domain.ErrConflict
		}
		release, err := decodeRelease(record.Release)
		if err != nil {
			return err
		}
		states, err := decodeComponents(record.Components)
		if err != nil {
			return err
		}
		keys := componentKeys(release.Package)
		for key, enabled := range input.Components {
			if !slices.Contains(keys, key) {
				return plugin_domain.ErrInvalid
			}
			states[key] = plugin_domain.ComponentState{Enabled: enabled}
		}
		var selected []string
		for key, state := range states {
			if state.Enabled {
				selected = append(selected, key)
			}
		}
		if len(selected) > 0 {
			if _, err := checkSelection(release.Package, selected); err != nil {
				return err
			}
		}
		if input.Enabled != nil {
			record.Enabled = *input.Enabled
		}
		if record.Components, err = json.Marshal(states); err != nil {
			return err
		}
		record.UpdatedAt = time.Now()
		if err := tx.AgentPluginInstall.UpdateInstall(ctx, &record); err != nil {
			return err
		}
		return s.reconcileConnections(ctx, tx, record.ID, release.Package, states)
	})
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	return s.InstallDetail(ctx, id)
}

// Rollback swaps the active and previous releases. Revoked secrets and cleared grants are not restored.
func (s *Service) Rollback(ctx context.Context, id int64, version int) (agent_resp.PluginInstallResponse, error) {
	err := s.repository.AgentPluginInstall.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentPluginInstall.LockInstall(ctx, id)
		if err != nil {
			return err
		}
		if record.Version != version {
			return plugin_domain.ErrConflict
		}
		previous, err := decodeRelease(record.PreviousRelease)
		if err != nil {
			return err
		}
		if previous == nil {
			return fmt.Errorf("%w: 没有可回滚的版本", plugin_domain.ErrInvalid)
		}
		states, err := decodeComponents(record.Components)
		if err != nil {
			return err
		}
		next := map[string]plugin_domain.ComponentState{}
		for _, key := range componentKeys(previous.Package) {
			next[key] = states[key]
		}
		if record.Components, err = json.Marshal(next); err != nil {
			return err
		}
		record.Release, record.PreviousRelease, record.UpdatedAt = record.PreviousRelease, record.Release, time.Now()
		if err := tx.AgentPluginInstall.UpdateInstall(ctx, &record); err != nil {
			return err
		}
		return s.reconcileConnections(ctx, tx, record.ID, previous.Package, next)
	})
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	return s.InstallDetail(ctx, id)
}

// Remove deletes an install and its connections, then collects its trees. A local skill's files stay in skills/.
func (s *Service) Remove(ctx context.Context, id int64, version int) error {
	var roots []string
	err := s.repository.AgentPluginInstall.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentPluginInstall.LockInstall(ctx, id)
		if err != nil {
			return err
		}
		if record.Version != version {
			return plugin_domain.ErrConflict
		}
		for _, raw := range []json.RawMessage{record.Release, record.PreviousRelease} {
			release, err := decodeRelease(raw)
			if err != nil {
				return err
			}
			if release != nil {
				roots = append(roots, release.Root)
			}
		}
		return tx.AgentPluginInstall.DeleteInstall(ctx, id)
	})
	if err != nil {
		return err
	}
	s.collect(ctx, roots...)
	return nil
}
