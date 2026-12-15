package plugin

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"strconv"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/plugin/format"
)

// RefreshParsed re-parses every install recorded under an older format.ParserRevision from its frozen files, so
// parser fixes reach existing installs without a download or a user action. Component choices are kept; one install
// that cannot be re-parsed keeps its recorded result and does not stop the others.
func (s *Service) RefreshParsed(ctx context.Context) error {
	installs, err := s.repository.AgentPluginInstall.Installs(ctx)
	if err != nil {
		return err
	}
	for _, record := range installs {
		release, err := decodeRelease(record.Release)
		if err != nil {
			return err
		}
		// Manual MCP connections have no files; their package is the user's own input, not a parse result.
		if release == nil || release.Root == "" || release.Parser == format.ParserRevision {
			continue
		}
		pkg, err := s.reparse(ctx, record, *release)
		if err != nil {
			slog.Warn("plugin: kept previous parse result", "install", record.ID, "root", release.Root, "error", err)
			continue
		}
		release.Package = pkg
		states, err := decodeComponents(record.Components)
		if err != nil {
			return err
		}
		if _, err := s.switchRelease(ctx, record.Kind, record.SourceKey, record.SourceID, record.EntryName, *release, states, &record); err != nil {
			slog.Warn("plugin: failed to store refreshed parse result", "install", record.ID, "error", err)
		}
	}
	return nil
}

// reparse parses the frozen files of one release with the options it was installed with.
func (s *Service) reparse(ctx context.Context, record repository.AgentPluginInstall, release plugin_domain.Release) (plugin_domain.Package, error) {
	tree, err := s.home.DescribeTree(ctx, release.Root)
	if err != nil {
		return plugin_domain.Package{}, homeError(err)
	}
	if tree.Digest != release.Digest {
		return plugin_domain.Package{}, fmt.Errorf("%w: release files changed on disk", plugin_domain.ErrDigestMismatch)
	}
	if record.Kind == plugin_domain.InstallLocalSkill {
		return s.localSkillPackage(ctx, record.EntryName, tree)
	}
	// A Claude marketplace entry is parsed together with its listing, which can narrow the skills it contains.
	var entry json.RawMessage
	if sourceID, err := strconv.ParseInt(record.SourceKey, 10, 64); err == nil && release.Origin.Format == plugin_domain.FormatClaude {
		source, err := s.repository.AgentPluginSource.Source(ctx, sourceID)
		if err != nil {
			return plugin_domain.Package{}, fmt.Errorf("listing of source %d: %w", sourceID, err)
		}
		entries, err := sourceEntries(source)
		if err != nil {
			return plugin_domain.Package{}, err
		}
		index := slices.IndexFunc(entries, func(e catalogEntry) bool { return e.Name == record.EntryName })
		if index < 0 {
			return plugin_domain.Package{}, fmt.Errorf("%w: entry %s left source %d", plugin_domain.ErrNotFound, record.EntryName, sourceID)
		}
		entry = entries[index].Raw
	}
	snap, err := newSnapshot()
	if err != nil {
		return plugin_domain.Package{}, err
	}
	defer snap.Close()
	count, total := 0, int64(0)
	for _, file := range tree.Files {
		data, err := s.home.ReadTreeFile(ctx, release.Root, file.Path)
		if err != nil {
			return plugin_domain.Package{}, homeError(err)
		}
		if err := snap.add(file.Path, bytes.NewReader(data), int64(len(data)), &count, &total); err != nil {
			return plugin_domain.Package{}, err
		}
	}
	pkg, err := format.ParsePackage(snap.FS(), format.Options{Format: release.Origin.Format, Entry: entry})
	if err != nil {
		return plugin_domain.Package{}, err
	}
	// Version normalisation happens at staging; keep the installed version label.
	pkg.Version = release.Package.Version
	return pkg, nil
}
