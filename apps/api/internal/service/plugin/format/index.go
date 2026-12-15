package format

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
)

// IndexFiles maps each marketplace format to its index location at a repository root.
var IndexFiles = map[string]string{
	plugin_domain.FormatOMW:    ".omw/marketplace.json",
	plugin_domain.FormatClaude: ".claude-plugin/marketplace.json",
	plugin_domain.FormatCodex:  ".agents/plugins/marketplace.json",
}

var (
	repoName  = regexp.MustCompile(`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`)
	commitSHA = regexp.MustCompile(`^[0-9a-f]{40}$`)
	semver    = regexp.MustCompile(`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$`)
)

// Index is a parsed marketplace. Entries keep their order from the index.
type Index struct {
	Title   string
	Entries []plugin_domain.CatalogEntry
	Raw     map[string]json.RawMessage
}

// DetectIndexes lists the marketplace formats present at a repository root.
func DetectIndexes(fsys fs.FS) []string {
	var found []string
	for _, format := range []string{plugin_domain.FormatOMW, plugin_domain.FormatClaude, plugin_domain.FormatCodex} {
		if exists(fsys, IndexFiles[format]) {
			found = append(found, format)
		}
	}
	return found
}

// ParseIndex reads one marketplace of repo. Relative sources resolve against the same repository snapshot.
func ParseIndex(fsys fs.FS, format, repo string) (Index, error) {
	data, err := fs.ReadFile(fsys, IndexFiles[format])
	if err != nil {
		return Index{}, fmt.Errorf("%w: 仓库中没有 %s", plugin_domain.ErrPackageInvalid, IndexFiles[format])
	}
	var top struct {
		Format    string                       `json:"format"`
		Name      string                       `json:"name"`
		Title     string                       `json:"title"`
		Interface struct{ DisplayName string } `json:"interface"`
		Metadata  struct{ PluginRoot string }  `json:"metadata"`
		Plugins   []json.RawMessage            `json:"plugins"`
	}
	if err := json.Unmarshal(trimBOM(data), &top); err != nil || top.Name == "" {
		return Index{}, fmt.Errorf("%w: 市场索引结构无效", plugin_domain.ErrPackageInvalid)
	}
	if format == plugin_domain.FormatOMW && top.Format != "omw.marketplace/v1" {
		return Index{}, fmt.Errorf("%w: 不支持的 OMW 索引版本 %q", plugin_domain.ErrPackageInvalid, top.Format)
	}
	index := Index{Title: cmpOr(top.Title, top.Interface.DisplayName, top.Name), Raw: map[string]json.RawMessage{}}
	seen := map[string]bool{}
	for _, raw := range top.Plugins {
		var entry plugin_domain.CatalogEntry
		switch format {
		case plugin_domain.FormatOMW:
			entry = omwEntry(raw, repo)
		case plugin_domain.FormatClaude:
			entry = claudeEntry(raw, repo, top.Metadata.PluginRoot)
		case plugin_domain.FormatCodex:
			entry = codexEntry(raw, repo)
		}
		if entry.Name == "" || seen[entry.Name] {
			continue
		}
		seen[entry.Name] = true
		entry.Title = cmpOr(entry.Title, entry.Name)
		index.Entries = append(index.Entries, entry)
		index.Raw[entry.Name] = raw
	}
	return index, nil
}

// relative resolves an index path inside the repository snapshot, rejecting escapes.
func relative(p string) (string, bool) {
	clean := path.Clean(strings.TrimPrefix(strings.TrimSpace(p), "./"))
	if clean == "." {
		return "", true
	}
	return clean, clean != ".." && !strings.HasPrefix(clean, "../") && !path.IsAbs(clean) && !strings.Contains(clean, "\\")
}

// githubRepo extracts owner/name from a GitHub HTTPS URL or shorthand.
func githubRepo(value string) (string, bool) {
	if repoName.MatchString(value) {
		return value, true
	}
	u, err := url.Parse(value)
	if err != nil || u.Scheme != "https" || !strings.EqualFold(u.Host, "github.com") || u.User != nil {
		return "", false
	}
	repo := strings.TrimSuffix(strings.Trim(u.Path, "/"), ".git")
	return repo, repoName.MatchString(repo)
}

// unsupportedEntry keeps an entry visible with the reason it cannot be installed.
func unsupportedEntry(entry plugin_domain.CatalogEntry, reason string) plugin_domain.CatalogEntry {
	entry.Status, entry.Reason = plugin_domain.StatusUnsupported, reason
	return entry
}

// omwEntry selects the highest stable release of an OMW listing.
func omwEntry(raw json.RawMessage, repo string) plugin_domain.CatalogEntry {
	var item struct {
		Name, Title, Description string
		Versions                 []struct {
			Version    string   `json:"version"`
			Components []string `json:"components"`
			Source     struct {
				Type, Path, URL, Commit, SHA256 string
			} `json:"source"`
		} `json:"versions"`
	}
	if json.Unmarshal(raw, &item) != nil || !packageName.MatchString(item.Name) {
		return plugin_domain.CatalogEntry{}
	}
	entry := plugin_domain.CatalogEntry{Name: item.Name, Title: item.Title, Description: item.Description, Repo: repo, Status: plugin_domain.StatusReady}
	best := -1
	for i, v := range item.Versions {
		match := semver.FindStringSubmatch(v.Version)
		if match == nil || match[4] != "" {
			continue
		}
		if best < 0 || compareSemver(v.Version, item.Versions[best].Version) > 0 {
			best = i
		}
	}
	if best < 0 {
		return unsupportedEntry(entry, "没有稳定版本")
	}
	v := item.Versions[best]
	entry.Version, entry.Components, entry.SHA256 = v.Version, v.Components, v.Source.SHA256
	switch v.Source.Type {
	case "path":
		p, ok := relative(v.Source.Path)
		if !ok {
			return unsupportedEntry(entry, "来源路径越界")
		}
		entry.Path = p
	case "git":
		target, ok := githubRepo(v.Source.URL)
		p, pathOK := relative(v.Source.Path)
		if !ok || !pathOK || !commitSHA.MatchString(v.Source.Commit) || v.Source.SHA256 == "" {
			return unsupportedEntry(entry, "Git 来源必须是 GitHub HTTPS 地址、40 位提交和内容摘要")
		}
		entry.Repo, entry.Commit, entry.Path = target, v.Source.Commit, p
	default:
		return unsupportedEntry(entry, "未知来源类型")
	}
	return entry
}

// claudeEntry reads a Claude Code marketplace entry: a relative path, a GitHub repo or a Git URL.
func claudeEntry(raw json.RawMessage, repo, pluginRoot string) plugin_domain.CatalogEntry {
	var item struct {
		Name, Description, Version, Category string
		Source                               json.RawMessage `json:"source"`
	}
	if json.Unmarshal(raw, &item) != nil || item.Name == "" {
		return plugin_domain.CatalogEntry{}
	}
	entry := plugin_domain.CatalogEntry{Name: item.Name, Description: item.Description, Version: item.Version, Category: item.Category, Repo: repo, Status: plugin_domain.StatusReady}
	if !packageName.MatchString(item.Name) {
		return unsupportedEntry(entry, "插件名不是工作台支持的目录名")
	}
	var local string
	if json.Unmarshal(item.Source, &local) == nil {
		// Claude resolves bare names under metadata.pluginRoot and "./" paths from the repository root.
		if !strings.HasPrefix(local, "./") && pluginRoot != "" {
			local = path.Join(pluginRoot, local)
		}
		p, ok := relative(local)
		if !ok {
			return unsupportedEntry(entry, "来源路径越界")
		}
		entry.Path = p
		return entry
	}
	var remote struct {
		Source, Repo, URL, Ref, SHA, Path string
	}
	if json.Unmarshal(item.Source, &remote) != nil {
		return unsupportedEntry(entry, "来源格式无效")
	}
	target, ok := githubRepo(cmpOr(remote.Repo, remote.URL))
	p, pathOK := relative(remote.Path)
	switch {
	case remote.Source != "github" && remote.Source != "url" && remote.Source != "git-subdir":
		return unsupportedEntry(entry, fmt.Sprintf("来源类型 %q 暂不支持", remote.Source))
	case !ok:
		return unsupportedEntry(entry, "目前只支持 GitHub 仓库")
	case !pathOK:
		return unsupportedEntry(entry, "来源路径越界")
	case remote.SHA != "" && !commitSHA.MatchString(remote.SHA):
		return unsupportedEntry(entry, "提交号无效")
	}
	entry.Repo, entry.Ref, entry.Commit, entry.Path = target, remote.Ref, remote.SHA, p
	return entry
}

// codexEntry reads a Codex marketplace entry. Installation policy NOT_AVAILABLE blocks it.
func codexEntry(raw json.RawMessage, repo string) plugin_domain.CatalogEntry {
	var item struct {
		Name, Category string
		Source         struct{ Source, Path, URL, Ref, SHA string }   `json:"source"`
		Policy         struct{ Installation, Authentication string }  `json:"policy"`
		Interface      struct{ DisplayName, ShortDescription string } `json:"interface"`
		Description    string                                         `json:"description"`
	}
	if json.Unmarshal(raw, &item) != nil || item.Name == "" {
		return plugin_domain.CatalogEntry{}
	}
	entry := plugin_domain.CatalogEntry{Name: item.Name, Title: item.Interface.DisplayName, Description: cmpOr(item.Description, item.Interface.ShortDescription), Category: item.Category, Repo: repo, Status: plugin_domain.StatusReady}
	switch {
	case !packageName.MatchString(item.Name):
		return unsupportedEntry(entry, "插件名不是工作台支持的目录名")
	case item.Policy.Installation == "NOT_AVAILABLE":
		entry.Status, entry.Reason = plugin_domain.StatusBlocked, "市场标记为不可安装"
		return entry
	}
	switch item.Source.Source {
	case "local", "":
		p, ok := relative(item.Source.Path)
		if !ok {
			return unsupportedEntry(entry, "来源路径越界")
		}
		entry.Path = p
	case "git", "github", "url":
		target, ok := githubRepo(item.Source.URL)
		if !ok || (item.Source.SHA != "" && !commitSHA.MatchString(item.Source.SHA)) {
			return unsupportedEntry(entry, "目前只支持 GitHub 仓库")
		}
		p, _ := relative(item.Source.Path)
		entry.Repo, entry.Ref, entry.Commit, entry.Path = target, item.Source.Ref, item.Source.SHA, p
	default:
		return unsupportedEntry(entry, fmt.Sprintf("来源类型 %q 暂不支持", item.Source.Source))
	}
	return entry
}

// compareSemver orders two stable versions by their numeric core.
func compareSemver(a, b string) int {
	pa, pb := semver.FindStringSubmatch(a), semver.FindStringSubmatch(b)
	for i := 1; i <= 3; i++ {
		x, _ := strconv.Atoi(pa[i])
		y, _ := strconv.Atoi(pb[i])
		if x != y {
			if x < y {
				return -1
			}
			return 1
		}
	}
	return 0
}
