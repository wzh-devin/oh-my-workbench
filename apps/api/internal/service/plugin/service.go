// Package plugin installs skills and MCP servers into the agent home and exposes them to chat as toolsets.
package plugin

import (
	"context"
	"crypto/cipher"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/platform/outbound"
	workbench_storage "github.com/devin/oh-my-workbench/api/internal/platform/workbench-storage"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/plugin/format"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Options wires the plugin service to the agent home, outbound routing and the credential key.
type Options struct {
	Home          *workbench_storage.HomeClient
	Routes        *outbound.Routes
	Allowed       []netip.Prefix
	EncryptionKey string
	// RootCAs replaces the system roots for plugin TLS, e.g. to trust a private CA of a LAN MCP server. Nil uses the system roots.
	RootCAs *x509.CertPool
}

// Service owns sources, installs and connections. Files live in the agent home; state lives in the database.
type Service struct {
	repository *repository.Store
	home       *workbench_storage.HomeClient
	routes     *outbound.Routes
	allowed    []netip.Prefix
	rootCAs    *x509.CertPool
	archives   *archiveCache
	cipher     cipher.AEAD
	// skillBodies caches SKILL.md instructions by frozen release directory.
	skillBodies sync.Map

	mu       sync.Mutex
	previews map[string]*preview
	// consumed maps a confirmed preview to its install, so a retried confirmation returns the same result.
	consumed map[string]int64
}

// NewService validates the options. Without a credential key, bearer secrets cannot be stored.
func NewService(repos *repository.Store, opts Options) (*Service, error) {
	if opts.Home == nil || opts.Routes == nil {
		return nil, errors.New("plugin: home client and outbound routes are required")
	}
	s := &Service{repository: repos, home: opts.Home, routes: opts.Routes, allowed: opts.Allowed, rootCAs: opts.RootCAs, archives: newArchiveCache(), previews: map[string]*preview{}, consumed: map[string]int64{}}
	key, err := credentialkey.Decode(opts.EncryptionKey)
	if err != nil {
		return nil, err
	}
	if key != nil {
		if s.cipher, err = credentialkey.NewCipher(key); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// homeError maps storage failures to domain errors at the home boundary.
func homeError(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, workbench_storage.ErrConflict):
		return plugin_domain.ErrConflict
	case errors.Is(err, workbench_storage.ErrFileTooLarge):
		return plugin_domain.ErrPackageTooLarge
	case errors.Is(err, workbench_storage.ErrInvalidRequest):
		return fmt.Errorf("%w: %v", plugin_domain.ErrPackageInvalid, err)
	case errors.Is(err, workbench_storage.ErrNotFound):
		return plugin_domain.ErrNotFound
	default:
		return fmt.Errorf("%w: %v", plugin_domain.ErrHomeUnavailable, err)
	}
}

// sourceResponse projects a source without its catalog.
func sourceResponse(record repository.AgentPluginSource) agent_resp.PluginSourceResponse {
	var entries []json.RawMessage
	_ = json.Unmarshal(record.Catalog, &entries)
	return agent_resp.PluginSourceResponse{
		ID: record.ID, Format: record.Format, Repo: record.Repo, Ref: record.Ref, Commit: record.CommitSHA, Title: record.Title,
		Entries: len(entries), SyncedAt: record.SyncedAt, LastError: record.LastError, Version: record.Version,
	}
}

// Sources lists marketplace sources.
func (s *Service) Sources(ctx context.Context) ([]agent_resp.PluginSourceResponse, error) {
	records, err := s.repository.AgentPluginSource.Sources(ctx)
	out := make([]agent_resp.PluginSourceResponse, 0, len(records))
	for _, record := range records {
		out = append(out, sourceResponse(record))
	}
	return out, err
}

// AddSource registers a repository as a marketplace and syncs it once. The ref is kept; each sync pins a commit.
func (s *Service) AddSource(ctx context.Context, userID int64, input agent_req.PluginSourceRequest) (agent_resp.PluginSourceResponse, error) {
	repo, ref, dir, err := ParseGitHubURL(input.URL)
	if err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	if dir != "" {
		return agent_resp.PluginSourceResponse{}, fmt.Errorf("%w: 市场来源必须是仓库根目录", plugin_domain.ErrInvalid)
	}
	commit, err := s.resolveCommit(ctx, userID, repo, ref)
	if err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	snap, err := s.fetchGitHub(ctx, userID, repo, commit, "")
	if err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	defer snap.Close()
	return s.createSource(ctx, repo, ref, commit, snap, input.Format)
}

// AddFromGitHub resolves one GitHub address by its content: a repository root with a marketplace index becomes a
// market source; any other repository or subdirectory is staged as a package to confirm. A root that holds both
// is treated as a marketplace, and its plugins install from the market list.
func (s *Service) AddFromGitHub(ctx context.Context, userID int64, input agent_req.PluginGitHubRequest) (agent_resp.PluginGitHubResponse, error) {
	repo, ref, dir, err := ParseGitHubURL(input.URL)
	if err != nil {
		return agent_resp.PluginGitHubResponse{}, err
	}
	ref = cmpOr(input.Ref, ref)
	if dir == "" {
		commit, err := s.resolveCommit(ctx, userID, repo, ref)
		if err != nil {
			return agent_resp.PluginGitHubResponse{}, err
		}
		snap, err := s.fetchGitHub(ctx, userID, repo, commit, "")
		if err != nil {
			return agent_resp.PluginGitHubResponse{}, err
		}
		defer snap.Close()
		if len(format.DetectIndexes(snap.FS())) > 0 {
			source, err := s.createSource(ctx, repo, ref, commit, snap, "")
			return agent_resp.PluginGitHubResponse{Source: &source}, err
		}
	}
	// The archive is cached by commit, so staging the package does not download the repository again.
	preview, err := s.previewGitHub(ctx, userID, repo, ref, dir, "", nil, "")
	return agent_resp.PluginGitHubResponse{Preview: &preview}, err
}

// createSource parses the marketplace index of a fetched repository root and records it as a synced source.
func (s *Service) createSource(ctx context.Context, repo, ref, commit string, snap *snapshot, formatName string) (agent_resp.PluginSourceResponse, error) {
	if found := format.DetectIndexes(snap.FS()); formatName == "" {
		switch len(found) {
		case 0:
			return agent_resp.PluginSourceResponse{}, fmt.Errorf("%w: 仓库根目录没有可识别的市场索引", plugin_domain.ErrPackageInvalid)
		case 1:
			formatName = found[0]
		default:
			return agent_resp.PluginSourceResponse{}, fmt.Errorf("%w: 仓库包含 %s 多个市场索引，请选择其一", plugin_domain.ErrInvalid, strings.Join(found, "、"))
		}
	}
	index, err := format.ParseIndex(snap.FS(), formatName, repo)
	if err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	now := time.Now()
	record := repository.AgentPluginSource{ID: idgen.Next(), Format: formatName, Repo: repo, Ref: cmpOr(ref, "HEAD"), CommitSHA: commit, Title: index.Title, SyncedAt: &now, Version: 1, CreatedAt: now, UpdatedAt: now}
	if record.Catalog, err = catalogJSON(index, commit); err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	if err := s.repository.AgentPluginSource.CreateSource(ctx, &record); err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	return sourceResponse(record), nil
}

// catalogEntry is a cached entry plus the raw index object a Claude strict:false install needs.
type catalogEntry struct {
	plugin_domain.CatalogEntry
	Raw json.RawMessage `json:"raw,omitempty"`
}

// catalogJSON pins relative entries to the index commit and keeps raw entries for Claude overrides.
func catalogJSON(index format.Index, commit string) (json.RawMessage, error) {
	entries := make([]catalogEntry, 0, len(index.Entries))
	for _, entry := range index.Entries {
		if entry.Commit == "" && entry.Ref == "" {
			entry.Commit = commit
		}
		entries = append(entries, catalogEntry{CatalogEntry: entry, Raw: index.Raw[entry.Name]})
	}
	return json.Marshal(entries)
}

// RefreshSource resyncs a source. A failed sync keeps the previous catalog and records the error.
func (s *Service) RefreshSource(ctx context.Context, userID, id int64) (agent_resp.PluginSourceResponse, error) {
	record, err := s.repository.AgentPluginSource.Source(ctx, id)
	if err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	sync := func() (format.Index, string, error) {
		commit, err := s.resolveCommit(ctx, userID, record.Repo, record.Ref)
		if err != nil {
			return format.Index{}, "", err
		}
		snap, err := s.fetchGitHub(ctx, userID, record.Repo, commit, "")
		if err != nil {
			return format.Index{}, "", err
		}
		defer snap.Close()
		index, err := format.ParseIndex(snap.FS(), record.Format, record.Repo)
		return index, commit, err
	}
	index, commit, syncErr := sync()
	now := time.Now()
	record.UpdatedAt = now
	if syncErr != nil {
		record.LastError = syncErr.Error()
	} else {
		record.LastError, record.CommitSHA, record.Title, record.SyncedAt = "", commit, index.Title, &now
		if record.Catalog, err = catalogJSON(index, commit); err != nil {
			return agent_resp.PluginSourceResponse{}, err
		}
	}
	record.Version++
	if err := s.repository.AgentPluginSource.SaveSource(ctx, &record); err != nil {
		return agent_resp.PluginSourceResponse{}, err
	}
	return sourceResponse(record), syncErr
}

// RemoveSource deletes a source. Installed packages keep their releases and stay manageable.
func (s *Service) RemoveSource(ctx context.Context, id int64) error {
	return s.repository.AgentPluginSource.DeleteSource(ctx, id)
}

// sourceEntries reads the cached catalog of one source.
func sourceEntries(record repository.AgentPluginSource) ([]catalogEntry, error) {
	var entries []catalogEntry
	if err := json.Unmarshal(record.Catalog, &entries); err != nil {
		return nil, fmt.Errorf("plugin: corrupt catalog cache of source %d: %w", record.ID, err)
	}
	return entries, nil
}

// Catalog merges all source catalogs with install state. Counts cover the full filtered result; an entry whose
// components the index does not declare counts as pending instead of being guessed into a category.
func (s *Service) Catalog(ctx context.Context, input agent_req.PluginCatalogRequest) (agent_resp.PluginCatalogResponse, error) {
	sources, err := s.repository.AgentPluginSource.Sources(ctx)
	if err != nil {
		return agent_resp.PluginCatalogResponse{}, err
	}
	installs, err := s.repository.AgentPluginInstall.Installs(ctx)
	if err != nil {
		return agent_resp.PluginCatalogResponse{}, err
	}
	installed := map[string]int64{}
	for _, install := range installs {
		installed[install.SourceKey+"/"+install.EntryName] = install.ID
	}
	out := agent_resp.PluginCatalogResponse{Items: []agent_resp.PluginCatalogItemResponse{}}
	query := strings.ToLower(strings.TrimSpace(input.Query))
	for _, source := range sources {
		if input.SourceID != 0 && source.ID != input.SourceID {
			continue
		}
		entries, err := sourceEntries(source)
		if err != nil {
			return out, err
		}
		for _, entry := range entries {
			text := strings.ToLower(entry.Name + " " + entry.Title + " " + entry.Description + " " + entry.Category)
			if query != "" && !strings.Contains(text, query) {
				continue
			}
			if input.Type != "" && !slices.Contains(entry.Components, input.Type) {
				continue
			}
			item := agent_resp.PluginCatalogItemResponse{CatalogEntry: entry.CatalogEntry, SourceID: source.ID, SourceTitle: source.Title}
			if id, ok := installed[fmt.Sprint(source.ID)+"/"+entry.Name]; ok {
				item.InstallID = &id
			}
			switch {
			case len(entry.Components) == 0:
				out.Pending++
			default:
				if slices.Contains(entry.Components, plugin_domain.ComponentSkill) {
					out.Skills++
				}
				if slices.Contains(entry.Components, plugin_domain.ComponentMCP) {
					out.MCP++
				}
			}
			out.Items = append(out.Items, item)
		}
	}
	return out, nil
}

// cmpOr returns the first non-empty string.
func cmpOr(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
