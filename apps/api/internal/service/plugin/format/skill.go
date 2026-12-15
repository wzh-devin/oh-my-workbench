// Package format parses package snapshots and marketplace indexes into the normalized plugin model.
// Every function here is pure: it reads an fs.FS snapshot and never touches the network, disk or host state.
package format

import (
	"bytes"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"go.yaml.in/yaml/v3"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
)

// MaxSkillBytes bounds one SKILL.md. Larger instructions are rejected rather than truncated.
const MaxSkillBytes = 128 << 10

var (
	skillName = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	// Claude Code runs !`command` blocks before showing a skill. Without that host they would reach the model as broken text.
	// A "!" right after a backtick is inline code such as `!`, not an interpolation, and a command never spans lines.
	shellInterpolation = regexp.MustCompile("(?m)(?:^|[^`])!`[^`\n]+`")
)

// Frontmatter splits a SKILL.md into its YAML header and body. Duplicate keys are rejected by the YAML decoder.
func Frontmatter(data []byte) (map[string]any, string, error) {
	text := strings.TrimPrefix(string(data), "\uFEFF")
	text = strings.ReplaceAll(text, "\r\n", "\n")
	rest, ok := strings.CutPrefix(text, "---\n")
	if !ok {
		return map[string]any{}, text, nil
	}
	header, body, ok := strings.Cut(rest, "\n---")
	if !ok {
		return nil, "", fmt.Errorf("SKILL.md 头部缺少结束分隔线")
	}
	body = strings.TrimPrefix(strings.TrimPrefix(body, "-"), "\n")
	meta := map[string]any{}
	if err := yaml.Unmarshal([]byte(header), &meta); err != nil {
		return nil, "", fmt.Errorf("SKILL.md 头部无效: %v", err)
	}
	return meta, body, nil
}

// firstParagraph is Claude's fallback description: the first non-heading paragraph of the body.
func firstParagraph(body string) string {
	for _, block := range strings.Split(body, "\n\n") {
		block = strings.TrimSpace(block)
		if block != "" && !strings.HasPrefix(block, "#") {
			return strings.Join(strings.Fields(block), " ")
		}
	}
	return ""
}

// parseSkill reads dir/SKILL.md from a snapshot and lists the files beside it as resources.
func parseSkill(fsys fs.FS, dir, format string) (plugin_domain.Skill, []plugin_domain.Diagnostic) {
	var resources []string
	_ = fs.WalkDir(fsys, dir, func(name string, entry fs.DirEntry, err error) error {
		// A nested SKILL.md is its own component, not a resource of this skill.
		if err == nil && !entry.IsDir() && path.Base(name) != "SKILL.md" {
			resources = append(resources, strings.TrimPrefix(name, dir+"/"))
		}
		return nil
	})
	data, err := fs.ReadFile(fsys, path.Join(dir, "SKILL.md"))
	if err != nil {
		data = nil
	}
	return ParseSkill(data, dir, format, resources)
}

// ParseSkill normalizes one SKILL.md. Lenient formats (Claude, Codex) fill a missing name and description
// the way their hosts do; the standard format requires both.
func ParseSkill(data []byte, dir, format string, resources []string) (plugin_domain.Skill, []plugin_domain.Diagnostic) {
	file := path.Join(dir, "SKILL.md")
	skill := plugin_domain.Skill{Name: path.Base(dir), Dir: dir, Invocation: plugin_domain.InvocationManual, Status: plugin_domain.StatusReady, Resources: slices.Sorted(slices.Values(resources))}
	if dir == "." {
		skill.Name = ""
	}
	var diags []plugin_domain.Diagnostic
	block := func(reason string) {
		skill.Status, skill.Reason = plugin_domain.StatusBlocked, reason
		diags = append(diags, plugin_domain.Diagnostic{Level: plugin_domain.DiagnosticError, Path: file, Message: reason})
	}
	if data == nil {
		block("无法读取 SKILL.md")
		return skill, diags
	}
	if len(data) > MaxSkillBytes || !utf8.Valid(data) {
		block("SKILL.md 超过 128 KiB 或不是 UTF-8 文本")
		return skill, diags
	}
	meta, body, err := Frontmatter(data)
	if err != nil {
		block(err.Error())
		return skill, diags
	}
	lenient := format == plugin_domain.FormatClaude || format == plugin_domain.FormatCodex
	if name, ok := meta["name"].(string); ok && name != "" {
		skill.Name = name
	} else if !lenient {
		block("SKILL.md 缺少 name")
	}
	if description, ok := meta["description"].(string); ok && strings.TrimSpace(description) != "" {
		skill.Description = strings.TrimSpace(description)
	} else if lenient {
		skill.Description = firstParagraph(body)
	}
	if skill.Description == "" && skill.Status == plugin_domain.StatusReady {
		block("SKILL.md 缺少 description")
	}
	if !skillName.MatchString(skill.Name) || len(skill.Name) > 64 {
		block(fmt.Sprintf("技能名 %q 必须是不超过 64 个字符的小写短横线格式", skill.Name))
	}
	if utf8.RuneCountInString(skill.Description) > 1024 {
		skill.Description = string([]rune(skill.Description)[:1024])
	}
	// Host-specific semantics that cannot run here are explained instead of silently ignored.
	switch {
	case skill.Status != plugin_domain.StatusReady:
	case meta["user-invocable"] == false:
		skill.Status, skill.Reason = plugin_domain.StatusUnsupported, "该技能只允许模型自动调用，工作台仅支持手动选用"
	case meta["context"] == "fork" || meta["agent"] != nil:
		skill.Status, skill.Reason = plugin_domain.StatusUnsupported, "依赖原平台的子代理上下文"
	case shellInterpolation.MatchString(body):
		skill.Status, skill.Reason = plugin_domain.StatusUnsupported, "依赖原平台在加载时执行 shell 命令"
	}
	if skill.Status == plugin_domain.StatusUnsupported {
		diags = append(diags, plugin_domain.Diagnostic{Level: plugin_domain.DiagnosticWarning, Path: file, Message: skill.Reason})
	}
	if tools, ok := meta["allowed-tools"]; ok && tools != nil {
		diags = append(diags, plugin_domain.Diagnostic{Level: plugin_domain.DiagnosticInfo, Path: file, Message: "allowed-tools 只作提示，不授予任何权限"})
	}
	return skill, diags
}

// SkillBody returns the instructions of a SKILL.md without its header.
func SkillBody(data []byte) (string, error) {
	_, body, err := Frontmatter(data)
	return strings.TrimSpace(body), err
}

// skillDirs finds directories directly below root that contain SKILL.md.
func skillDirs(fsys fs.FS, root string) []string {
	entries, err := fs.ReadDir(fsys, root)
	if err != nil {
		return nil
	}
	var dirs []string
	for _, entry := range entries {
		dir := path.Join(root, entry.Name())
		if entry.IsDir() && exists(fsys, path.Join(dir, "SKILL.md")) {
			dirs = append(dirs, dir)
		}
	}
	return dirs
}

// exists reports whether a regular file exists in the snapshot.
func exists(fsys fs.FS, name string) bool {
	info, err := fs.Stat(fsys, name)
	return err == nil && info.Mode().IsRegular()
}

// isDir reports whether a directory exists in the snapshot.
func isDir(fsys fs.FS, name string) bool {
	info, err := fs.Stat(fsys, name)
	return err == nil && info.IsDir()
}

// trimBOM removes a UTF-8 byte order mark before JSON decoding.
func trimBOM(data []byte) []byte { return bytes.TrimPrefix(data, []byte("\uFEFF")) }
