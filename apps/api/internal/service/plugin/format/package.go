package format

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"strings"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
)

// ParserRevision identifies the parse rules. Bump it with any change that parses unchanged files differently;
// installs recorded under an older revision are re-parsed from their frozen files when the API starts.
const ParserRevision = 1

// OMWExtension is the namespace of Workbench hints inside a generic plugin.json.
const OMWExtension = "wang.devin.omw"

var packageName = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$`)

// Options selects the parser. Format comes from the index the user installs from; empty means detect.
// Entry is a Claude marketplace entry, which can stand in for a missing plugin.json.
type Options struct {
	Format string
	Entry  json.RawMessage
}

// manifest holds the fields the three families share, with family-specific fields kept raw.
type manifest struct {
	Name        string                       `json:"name"`
	Version     string                       `json:"version"`
	Description string                       `json:"description"`
	Strict      *bool                        `json:"strict"`
	Skills      json.RawMessage              `json:"skills"`
	MCPServers  json.RawMessage              `json:"mcpServers"`
	Interface   struct{ DisplayName string } `json:"interface"`
	Extensions  map[string]json.RawMessage   `json:"extensions"`
	Hosted      map[string]json.RawMessage   `json:"-"`
}

type omwExtension struct {
	Format      int    `json:"format"`
	DisplayName string `json:"displayName"`
	Skills      map[string]struct {
		Invocation  string   `json:"invocation"`
		RequiresMCP []string `json:"requiresMcp"`
	} `json:"skills"`
	Servers map[string]struct {
		Auth string `json:"auth"`
	} `json:"servers"`
}

// hostOnly lists Claude and Codex manifest keys and directories whose behavior needs the original host.
var hostOnly = map[string]string{
	"commands": "斜杠命令", "agents": "子代理", "hooks": "生命周期钩子", "lspServers": "语言服务器",
	"outputStyles": "输出样式", "apps": "原平台应用映射", "monitors": "监控器",
}

// Detect lists the package families whose manifest exists at the snapshot root.
func Detect(fsys fs.FS) []string {
	var found []string
	if exists(fsys, ".claude-plugin/plugin.json") {
		found = append(found, plugin_domain.FormatClaude)
	}
	if exists(fsys, ".codex-plugin/plugin.json") {
		found = append(found, plugin_domain.FormatCodex)
	}
	if exists(fsys, "plugin.json") {
		found = append(found, plugin_domain.FormatGeneric)
	}
	if len(found) == 0 && (exists(fsys, "SKILL.md") || len(skillDirs(fsys, "skills")) > 0) {
		found = append(found, plugin_domain.FormatSkill)
	}
	return found
}

// ParsePackage normalizes one package snapshot. It fails only on structural errors; unusable components
// stay in the result with a status and reason so the preview can explain them.
func ParsePackage(fsys fs.FS, opts Options) (plugin_domain.Package, error) {
	format := opts.Format
	if format == "" || format == plugin_domain.FormatOMW {
		found := Detect(fsys)
		switch {
		case format == plugin_domain.FormatOMW:
			format = plugin_domain.FormatGeneric
		case len(found) == 0 && len(opts.Entry) > 0:
			format = plugin_domain.FormatClaude
		case len(found) == 0:
			return plugin_domain.Package{}, fmt.Errorf("%w: 没有找到 plugin.json 或 SKILL.md", plugin_domain.ErrPackageInvalid)
		case len(found) > 1:
			return plugin_domain.Package{}, fmt.Errorf("%w: 同时存在 %s 清单，请从对应市场入口安装或指定格式", plugin_domain.ErrPackageInvalid, strings.Join(found, "、"))
		default:
			format = found[0]
		}
	}
	pkg := plugin_domain.Package{Format: format, Skills: []plugin_domain.Skill{}, Servers: []plugin_domain.Server{}, Diagnostics: []plugin_domain.Diagnostic{}}
	var m manifest
	var skillRoots []string
	var mcpFiles []string
	var inlineMCP json.RawMessage
	switch format {
	case plugin_domain.FormatSkill:
		if exists(fsys, "SKILL.md") {
			skill, diags := parseSkill(fsys, ".", format)
			pkg.Name, pkg.Title, pkg.Description = skill.Name, skill.Name, skill.Description
			pkg.Skills, pkg.Diagnostics = append(pkg.Skills, skill), append(pkg.Diagnostics, diags...)
			return pkg, checkName(pkg.Name)
		}
		skillRoots = []string{"skills"}
	case plugin_domain.FormatClaude:
		if err := readManifest(fsys, ".claude-plugin/plugin.json", &m); err != nil {
			return pkg, err
		}
		if len(opts.Entry) > 0 {
			var entry manifest
			if err := json.Unmarshal(opts.Entry, &entry); err != nil {
				return pkg, fmt.Errorf("%w: 市场条目无效", plugin_domain.ErrPackageInvalid)
			}
			declares := len(entry.Skills) > 0 || len(entry.MCPServers) > 0
			switch {
			case m.Name == "":
				m = entry
			case entry.Strict != nil && !*entry.Strict && declares:
				// strict:false lets the entry define components; a manifest that does too makes the result ambiguous.
				if len(m.Skills) > 0 || len(m.MCPServers) > 0 {
					return pkg, fmt.Errorf("%w: 市场条目与 plugin.json 同时声明组件", plugin_domain.ErrPackageInvalid)
				}
				m.Skills, m.MCPServers = entry.Skills, entry.MCPServers
			}
			if m.Description == "" {
				m.Description = entry.Description
			}
		}
		// Declared skill paths are the whole set: a marketplace entry that shares a repository root lists only its own skills.
		skillRoots = manifestPaths(m.Skills)
		if len(skillRoots) == 0 {
			skillRoots = []string{"skills"}
		}
		mcpFiles, inlineMCP = mcpSources(m.MCPServers, ".mcp.json")
		hostDiagnostics(fsys, &pkg, m.Hosted, "commands", "agents", "hooks")
	case plugin_domain.FormatCodex:
		if err := readManifest(fsys, ".codex-plugin/plugin.json", &m); err != nil {
			return pkg, err
		}
		skillRoots = manifestPaths(m.Skills)
		if len(skillRoots) == 0 {
			skillRoots = []string{"skills"}
		}
		mcpFiles, inlineMCP = mcpSources(m.MCPServers, ".mcp.json")
		hostDiagnostics(fsys, &pkg, m.Hosted)
	case plugin_domain.FormatGeneric:
		if err := readManifest(fsys, "plugin.json", &m); err != nil {
			return pkg, err
		}
		skillRoots = []string{"skills"}
		mcpFiles = []string{"mcp.json"}
	default:
		return pkg, fmt.Errorf("%w: 未知格式 %q", plugin_domain.ErrPackageInvalid, format)
	}
	pkg.Name, pkg.Version, pkg.Description = m.Name, strings.SplitN(m.Version, "+", 2)[0], m.Description
	pkg.Title = cmpOr(m.Interface.DisplayName, m.Name)
	seen := map[string]bool{}
	for _, root := range skillRoots {
		dirs := skillDirs(fsys, root)
		if exists(fsys, path.Join(root, "SKILL.md")) {
			dirs = []string{root}
		}
		for _, dir := range dirs {
			skill, diags := parseSkill(fsys, dir, format)
			pkg.Diagnostics = append(pkg.Diagnostics, diags...)
			if seen[skill.Name] {
				continue
			}
			seen[skill.Name] = true
			pkg.Skills = append(pkg.Skills, skill)
		}
	}
	for _, file := range mcpFiles {
		if !exists(fsys, file) {
			continue
		}
		data, err := fs.ReadFile(fsys, file)
		if err != nil {
			return pkg, err
		}
		if err := addServers(&pkg, data, file); err != nil {
			return pkg, err
		}
	}
	if len(inlineMCP) > 0 {
		if err := addServers(&pkg, inlineMCP, "plugin.json#mcpServers"); err != nil {
			return pkg, err
		}
	}
	if raw, ok := m.Extensions[OMWExtension]; ok {
		if err := applyOMW(&pkg, raw); err != nil {
			return pkg, err
		}
	}
	if len(pkg.Skills) == 0 && len(pkg.Servers) == 0 {
		pkg.Diagnostics = append(pkg.Diagnostics, plugin_domain.Diagnostic{Level: plugin_domain.DiagnosticWarning, Message: "包内没有工作台可用的技能或 MCP 服务"})
	}
	return pkg, checkName(pkg.Name)
}

// checkName enforces the directory-safe package name every install path depends on.
func checkName(name string) error {
	if !packageName.MatchString(name) {
		return fmt.Errorf("%w: 包名 %q 必须是小写字母、数字、点、下划线或短横线", plugin_domain.ErrPackageInvalid, name)
	}
	return nil
}

// readManifest decodes a manifest and keeps the host-only keys for diagnostics.
func readManifest(fsys fs.FS, file string, out *manifest) error {
	data, err := fs.ReadFile(fsys, file)
	if err != nil {
		return nil
	}
	var keys map[string]json.RawMessage
	if json.Unmarshal(trimBOM(data), &keys) != nil || json.Unmarshal(trimBOM(data), out) != nil {
		return fmt.Errorf("%w: %s 不是有效的 JSON", plugin_domain.ErrPackageInvalid, file)
	}
	out.Hosted = map[string]json.RawMessage{}
	for key := range hostOnly {
		if value, ok := keys[key]; ok {
			out.Hosted[key] = value
		}
	}
	return nil
}

// hostDiagnostics reports manifest keys and conventional directories that need the original host.
func hostDiagnostics(fsys fs.FS, pkg *plugin_domain.Package, keys map[string]json.RawMessage, dirs ...string) {
	reported := map[string]bool{}
	for key := range keys {
		reported[key] = true
	}
	for _, dir := range dirs {
		if isDir(fsys, dir) {
			reported[dir] = true
		}
	}
	names := make([]string, 0, len(reported))
	for key := range reported {
		names = append(names, key)
	}
	slices.Sort(names)
	for _, key := range names {
		pkg.Diagnostics = append(pkg.Diagnostics, plugin_domain.Diagnostic{Level: plugin_domain.DiagnosticWarning, Path: key, Message: hostOnly[key] + "依赖原平台，不会安装或执行"})
	}
}

// manifestPaths reads a string or string array of package-relative paths, dropping any that escape the root.
func manifestPaths(raw json.RawMessage) []string {
	var list []string
	var one string
	if json.Unmarshal(raw, &one) == nil && one != "" {
		list = []string{one}
	} else {
		_ = json.Unmarshal(raw, &list)
	}
	var clean []string
	for _, p := range list {
		p = path.Clean(strings.TrimPrefix(p, "./"))
		if p != ".." && !strings.HasPrefix(p, "../") && !path.IsAbs(p) {
			clean = append(clean, p)
		}
	}
	return clean
}

// mcpSources splits the mcpServers field into config files to read and an inline object.
func mcpSources(raw json.RawMessage, fallback string) ([]string, json.RawMessage) {
	trimmed := strings.TrimSpace(string(raw))
	if strings.HasPrefix(trimmed, "{") {
		return []string{fallback}, raw
	}
	if files := manifestPaths(raw); len(files) > 0 {
		return files, nil
	}
	return []string{fallback}, nil
}

// addServers merges servers from one config, keeping the first declaration of a name.
func addServers(pkg *plugin_domain.Package, data []byte, file string) error {
	servers, diags, err := ParseMCPConfig(data, file)
	if err != nil {
		return err
	}
	pkg.Diagnostics = append(pkg.Diagnostics, diags...)
	for _, server := range servers {
		if !slices.ContainsFunc(pkg.Servers, func(s plugin_domain.Server) bool { return s.Name == server.Name }) {
			pkg.Servers = append(pkg.Servers, server)
		}
	}
	return nil
}

// applyOMW applies Workbench hints. They may narrow or annotate components, never add processes or permissions.
func applyOMW(pkg *plugin_domain.Package, raw json.RawMessage) error {
	var ext omwExtension
	if json.Unmarshal(raw, &ext) != nil || ext.Format != 1 {
		return fmt.Errorf("%w: 不支持的 OMW 扩展版本", plugin_domain.ErrPackageInvalid)
	}
	if ext.DisplayName != "" {
		pkg.Title = ext.DisplayName
	}
	for name, hint := range ext.Skills {
		index := slices.IndexFunc(pkg.Skills, func(s plugin_domain.Skill) bool { return s.Name == name })
		if index < 0 {
			return fmt.Errorf("%w: OMW 扩展引用了不存在的技能 %q", plugin_domain.ErrPackageInvalid, name)
		}
		if hint.Invocation == plugin_domain.InvocationSuggest {
			pkg.Skills[index].Invocation = plugin_domain.InvocationSuggest
		}
		for _, server := range hint.RequiresMCP {
			if !slices.ContainsFunc(pkg.Servers, func(s plugin_domain.Server) bool { return s.Name == server }) {
				return fmt.Errorf("%w: 技能 %q 依赖不存在的 MCP 服务 %q", plugin_domain.ErrPackageInvalid, name, server)
			}
		}
		pkg.Skills[index].RequiresMCP = hint.RequiresMCP
	}
	for name, hint := range ext.Servers {
		index := slices.IndexFunc(pkg.Servers, func(s plugin_domain.Server) bool { return s.Name == name })
		if index < 0 {
			return fmt.Errorf("%w: OMW 扩展引用了不存在的 MCP 服务 %q", plugin_domain.ErrPackageInvalid, name)
		}
		server := &pkg.Servers[index]
		if server.Status == plugin_domain.StatusReady && hint.Auth == plugin_domain.AuthBearer {
			server.Auth, server.Status = plugin_domain.AuthBearer, plugin_domain.StatusNeedsSetup
		}
		if server.Status == plugin_domain.StatusReady && hint.Auth == plugin_domain.AuthOAuth2 {
			server.Auth, server.Status, server.Reason = plugin_domain.AuthOAuth2, plugin_domain.StatusUnsupported, "需要 OAuth 授权，暂不支持"
		}
	}
	return nil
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
