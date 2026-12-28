package subapp

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
	strict_json "sigs.k8s.io/json"
)

type catalogItem struct {
	Icon    string `json:"icon,omitempty"`
	system  bool
	ID      string `json:"id"`
	Name    string `json:"name"`
	Summary string `json:"summary"`
	Version string `json:"version"`
	URL     string `json:"url"`
	SHA256  string `json:"sha256"`
}

// downloadCatalogFile fetches an admitted catalog URL without redirects, cookies or proxy credentials.
func downloadCatalogFile(ctx context.Context, address string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, domain.ErrCatalog
	}
	client := http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return nil, domain.ErrCatalog
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, domain.ErrCatalog
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(raw)) > limit {
		return nil, domain.ErrCatalog
	}
	return raw, nil
}

// catalog rejects the whole document on duplicate or ambiguous ownership.
func (s *Service) catalog(ctx context.Context) ([]catalogItem, error) {
	if s.opts.CatalogURL == "" {
		return nil, nil
	}
	origin, err := url.Parse(s.opts.CatalogURL)
	if err != nil || origin.Scheme != "https" || origin.Hostname() == "" || origin.User != nil || origin.Fragment != "" {
		return nil, domain.ErrCatalog
	}
	raw, err := downloadCatalogFile(ctx, s.opts.CatalogURL, 1<<20)
	if err != nil {
		return nil, err
	}
	var doc struct {
		Version int           `json:"schemaVersion"`
		Items   []catalogItem `json:"items"`
	}
	issues, err := strict_json.UnmarshalStrict(raw, &doc)
	if err != nil || len(issues) > 0 || !utf8.Valid(raw) || doc.Version != domain.SchemaVersion || doc.Items == nil {
		return nil, domain.ErrCatalog
	}
	seen := map[string]bool{}
	for _, item := range doc.Items {
		u, err := url.Parse(item.URL)
		if err != nil || u.Scheme != "https" || u.Host != origin.Host || u.User != nil || u.Fragment != "" {
			return nil, domain.ErrCatalog
		}
		if seen[item.ID] || s.systemApp(item.ID) != nil || domain.ReservedSlugs[item.ID] ||
			!domain.SlugPattern.MatchString(item.ID) || strings.Contains(item.ID, "--") {
			return nil, domain.ErrCatalog
		}
		if domain.ValidateIcon(item.Icon) != nil || strings.TrimSpace(item.Name) == "" || utf8.RuneCountInString(item.Name) > 60 ||
			utf8.RuneCountInString(item.Summary) > 200 || strings.TrimSpace(item.Version) == "" {
			return nil, domain.ErrCatalog
		}
		digest, err := hex.DecodeString(item.SHA256)
		if err != nil || len(digest) != sha256.Size || item.SHA256 != strings.ToLower(item.SHA256) {
			return nil, domain.ErrCatalog
		}
		seen[item.ID] = true
	}
	return doc.Items, nil
}

// Catalog exposes immutable selections separately so a failed fetch cannot suppress installed applications.
func (s *Service) Catalog(ctx context.Context) ([]subapp_resp.MarketEntryResponse, error) {
	items, err := s.catalog(ctx)
	if err != nil {
		return nil, err
	}
	entries := make([]subapp_resp.MarketEntryResponse, 0, len(items))
	for _, item := range items {
		entries = append(entries, subapp_resp.MarketEntryResponse{ID: item.ID, Name: item.Name, Summary: item.Summary, Icon: item.Icon, External: true, Version: item.Version, Digest: item.SHA256})
	}
	return entries, nil
}

// Install fetches a selected release without accepting client-supplied URLs or changing live traffic.
func (s *Service) Install(ctx context.Context, userID int64, key, digest string) (subapp_resp.MarketEntryResponse, error) {
	var result subapp_resp.MarketEntryResponse
	items, err := s.catalog(ctx)
	if err != nil {
		return result, err
	}
	for _, item := range items {
		if item.ID != key {
			continue
		}
		if digest != item.SHA256 {
			return result, domain.ErrConflict
		}
		app, err := s.repo.SubApp.AppBySlug(ctx, key)
		if errors.Is(err, domain.ErrNotFound) {
			now := time.Now()
			app = repository.SubApp{ID: idgen.Next(), Slug: key, Name: item.Name, Summary: item.Summary, CreatedBy: userID, Version: 1, CreatedAt: now, UpdatedAt: now}
		} else if err != nil {
			return result, err
		} else if app.CatalogReleaseID == nil {
			return result, domain.ErrSlugTaken
		}
		if app.CatalogDigest != digest {
			raw, err := downloadCatalogFile(ctx, item.URL, 64<<20)
			if err != nil {
				return result, err
			}
			if fmt.Sprintf("%x", sha256.Sum256(raw)) != digest {
				return result, domain.ErrCatalog
			}
			release, err := s.register(ctx, userID, app, raw, registration{item: &item, source: domain.SourceCatalog})
			if err != nil {
				return result, err
			}
			app.CatalogReleaseID = &release.ID
		}
		return subapp_resp.MarketEntryResponse{ID: key, Name: app.Name, Summary: item.Summary, Icon: item.Icon, External: true, Installation: fmt.Sprint(app.ID), ReleaseID: fmt.Sprint(*app.CatalogReleaseID), InstalledDigest: digest, Version: item.Version}, nil
	}
	return result, domain.ErrNotFound
}

// Installed derives navigation from the active deployment, independently of the current catalog version.
func (s *Service) Installed(ctx context.Context, navigation bool) ([]subapp_resp.MarketEntryResponse, error) {
	entries := make([]subapp_resp.MarketEntryResponse, 0, len(s.opts.SystemApps))
	// Keep switches in their original order across the first install and later retries.
	slots := make(map[string]int)
	if !navigation {
		for _, system := range s.opts.SystemApps {
			slots[system.ID] = len(entries)
			entries = append(entries, subapp_resp.MarketEntryResponse{ID: system.ID, Name: system.Name, Summary: system.Summary, Icon: system.Icon, External: true, System: true})
		}
	}
	apps, err := s.repo.SubApp.Apps(ctx)
	if err != nil {
		return nil, err
	}
	for _, app := range apps {
		system := s.systemApp(app.Slug)
		if app.CatalogReleaseID == nil {
			continue
		}
		entry := subapp_resp.MarketEntryResponse{System: system != nil, ID: app.Slug, Name: app.Name, Summary: app.ReleaseDescription, Icon: app.Icon, External: true, Installation: fmt.Sprint(app.ID), ReleaseID: fmt.Sprint(*app.CatalogReleaseID), InstalledDigest: app.CatalogDigest, Version: app.CatalogVersion, Published: app.CurrentDeploymentID != nil}
		// Older releases can have a saved catalog summary but no manifest description.
		if entry.Summary == "" {
			entry.Summary = app.Summary
		}
		if entry.Published && !app.Stopped {
			manifest, err := s.repo.SubApp.ServingManifest(ctx, app.Slug, app.ID, *app.CurrentDeploymentID)
			if err != nil {
				return nil, err
			}
			entry.Enabled = true
			entry.Deployment = fmt.Sprint(*app.CurrentDeploymentID)
			s.directory.mu.RLock()
			if current := s.directory.apps[app.ID]; current != nil && current.deployment == *app.CurrentDeploymentID {
				entry.Capabilities = map[string]string{}
				for _, op := range current.app.Actions {
					if name := op.Binding.Capability; name != "" {
						entry.Capabilities[name] = string(op.Effect)
					}
				}
			}
			s.directory.mu.RUnlock()
			if nav := manifest.Navigation; nav != nil {
				entry.Href = "/apps/open?" + url.Values{"app": {app.Slug}, "installation": {entry.Installation}, "return": {nav.Path}}.Encode()
			}
		}
		if slot, ok := slots[app.Slug]; ok {
			entries[slot] = entry
		} else if !navigation || entry.Href != "" {
			entries = append(entries, entry)
		}
	}
	return entries, nil
}
