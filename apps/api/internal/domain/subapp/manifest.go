package subapp

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"maps"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/google/go-containerregistry/pkg/name"
	"github.com/google/jsonschema-go/jsonschema"
	strict_json "sigs.k8s.io/json"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
)

var (
	// SlugPattern is one DNS label; the app is served at <slug>.<SUB_APP_DOMAIN>.
	SlugPattern   = regexp.MustCompile(`^[a-z][a-z0-9-]{1,30}[a-z0-9]$`)
	envKeyPattern = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,63}$`)
	modePattern   = regexp.MustCompile(`^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`)
	hostPattern   = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+:[0-9]{1,5}$`)
)

// ReservedSlugs cannot be used as app subdomains.
var ReservedSlugs = map[string]bool{"www": true, "api": true, "app": true, "apps": true, "admin": true, "static": true, "omw": true}

// reservedEnvPrefixes and reservedEnvKeys are set by the platform and cannot be declared.
var (
	reservedEnvPrefixes = []string{"OMW_"}
	reservedEnvKeys     = map[string]bool{"PORT": true, "DATABASE_URL": true}
)

// effectRank orders action effects from least to most strict.
var effectRank = map[appaction.Effect]int{
	appaction.Read: 0, appaction.Sensitive: 1, appaction.Upload: 2, appaction.Write: 2, appaction.Destructive: 3,
}

// Manifest is manifest.json at the root of a release.
type Manifest struct {
	SchemaVersion   int                 `json:"schemaVersion,omitempty"`
	Components      *Components         `json:"components,omitempty"`
	Storage         *StorageDeclaration `json:"storage,omitempty"`
	Uses            []UseDeclaration    `json:"uses,omitempty"`
	Name            string              `json:"name"`
	Runtime         string              `json:"runtime,omitempty"`
	Entry           string              `json:"entry,omitempty"`
	SPAFallback     *bool               `json:"spaFallback,omitempty"`
	HealthCheckPath string              `json:"healthCheckPath,omitempty"`
	Env             []EnvDeclaration    `json:"env,omitempty"`
	Egress          []string            `json:"egress,omitempty"`
	Resources       Resources           `json:"resources,omitzero"`
	Actions         []ActionDecl        `json:"actions,omitempty"`
}

// EnvDeclaration declares one variable the release reads.
type EnvDeclaration struct {
	Key         string `json:"key"`
	Stage       string `json:"stage"`
	Secret      bool   `json:"secret,omitempty"`
	Required    bool   `json:"required,omitempty"`
	Description string `json:"description,omitempty"`
}

// Release and runtime limits are shared by the upload service and the isolated node worker.
const (
	MaxReleaseFiles  = 5000
	MaxReleaseBytes  = 200 << 20
	MaxFileBytes     = 50 << 20
	DefaultMemoryMiB = 256
	DefaultCPUMilli  = 500
)

// Resources are the limits a release asks for, or the limits a config grants.
type Resources struct {
	MemoryMiB   int `json:"memoryMiB,omitempty"`
	CPUMilli    int `json:"cpuMilli,omitempty"`
	IdleMinutes int `json:"idleMinutes,omitempty"`
}

// ActionDecl is an action the release exposes to the Agent and other apps.
type ActionDecl struct {
	Input       map[string]any   `json:"input,omitempty"`
	Preload     bool             `json:"preload,omitempty"`
	Mode        string           `json:"mode"`
	Title       string           `json:"title"`
	Description string           `json:"description,omitempty"`
	Effect      appaction.Effect `json:"effect"`
}

// Normalize fills defaults and checks the manifest, returning a message that names the first problem.
func (m *Manifest) Normalize() error {
	m.Name = strings.TrimSpace(m.Name)
	if m.Name == "" || len([]rune(m.Name)) > 60 {
		return fmt.Errorf("%w：name 需要 1–60 个字符", ErrManifestInvalid)
	}
	if m.SchemaVersion == SchemaV2 {
		if err := m.validateComponents(); err != nil {
			return err
		}
	} else if err := m.normalizeLegacy(); err != nil {
		return err
	}
	static := m.Runtime == RuntimeStatic || (m.Components != nil && m.Components.API == nil)
	seen := map[string]bool{}
	for _, item := range m.Env {
		if !ValidEnvKey(item.Key) {
			return fmt.Errorf("%w：变量名 %q 无效或为平台保留", ErrManifestInvalid, item.Key)
		}
		if seen[item.Key] {
			return fmt.Errorf("%w：变量 %s 重复声明", ErrManifestInvalid, item.Key)
		}
		seen[item.Key] = true
		if item.Stage != StageBuild && item.Stage != StageRuntime {
			return fmt.Errorf("%w：变量 %s 的 stage 只能是 build 或 runtime", ErrManifestInvalid, item.Key)
		}
		// Build-time values end up in code the browser downloads, so they cannot hold secrets.
		if item.Stage == StageBuild && item.Secret {
			return fmt.Errorf("%w：构建期变量 %s 不能标为 secret", ErrManifestInvalid, item.Key)
		}
		if static && item.Stage != StageBuild {
			return fmt.Errorf("%w：静态应用只能声明构建期变量（%s）", ErrManifestInvalid, item.Key)
		}
	}
	for _, host := range m.Egress {
		if !ValidEgressHost(host) {
			return fmt.Errorf("%w：出口 %q 需要写成 主机:端口", ErrManifestInvalid, host)
		}
	}
	modes := map[string]bool{}
	for _, action := range m.Actions {
		if !modePattern.MatchString(action.Mode) || modes[action.Mode] {
			return fmt.Errorf("%w：action %q 无效或重复", ErrManifestInvalid, action.Mode)
		}
		modes[action.Mode] = true
		if m.SchemaVersion == SchemaV2 {
			if action.Preload && action.Effect != appaction.Read {
				return fmt.Errorf("%w：只能预载只读 action", ErrManifestInvalid)
			}
			if action.Input["type"] != "object" {
				return fmt.Errorf("%w：action %s 需要对象类型的 input", ErrManifestInvalid, action.Mode)
			}
			var schema jsonschema.Schema
			raw, err := json.Marshal(action.Input)
			if err != nil {
				return err
			}
			if err = json.Unmarshal(raw, &schema); err == nil {
				_, err = schema.Resolve(nil)
			}
			if err != nil {
				return fmt.Errorf("%w：action %s 的 input Schema 无效", ErrManifestInvalid, action.Mode)
			}
		} else if action.Input != nil || action.Preload {
			return fmt.Errorf("%w：input 和 preload 需要 schemaVersion 2", ErrManifestInvalid)
		}
		if _, ok := effectRank[action.Effect]; !ok || strings.TrimSpace(action.Title) == "" {
			return fmt.Errorf("%w：action %s 需要 title 和有效的 effect", ErrManifestInvalid, action.Mode)
		}
	}
	if static && (len(m.Egress) > 0 || len(m.Actions) > 0) {
		return fmt.Errorf("%w：静态应用不能声明 egress 或 actions", ErrManifestInvalid)
	}
	return nil
}

// AtLeastAsStrict reports whether an effect override keeps or tightens the declared effect.
func AtLeastAsStrict(declared, override appaction.Effect) bool {
	want, ok := effectRank[override]
	return ok && want >= effectRank[declared]
}

// ValidEnvKey reports whether a key may be set by an app config.
func ValidEnvKey(key string) bool {
	return envKeyPattern.MatchString(key) && !reservedEnvKeys[key] && !hasReservedPrefix(key)
}

// ValidEgressHost reports whether a host:port entry is well formed.
func ValidEgressHost(host string) bool {
	_, port, _ := strings.Cut(host, ":")
	n, err := strconv.ParseUint(port, 10, 16)
	return err == nil && n > 0 && hostPattern.MatchString(host)
}

func hasReservedPrefix(key string) bool {
	for _, prefix := range reservedEnvPrefixes {
		if strings.HasPrefix(key, prefix) {
			return true
		}
	}
	return false
}

// normalizeLegacy preserves the original static and Deno defaults used by stored releases.
func (m *Manifest) normalizeLegacy() error {
	if m.Runtime != RuntimeStatic && m.Runtime != RuntimeDeno {
		return fmt.Errorf("%w：runtime 只能是 static 或 deno", ErrManifestInvalid)
	}
	if m.Entry == "" {
		m.Entry = "index.html"
		if m.Runtime == RuntimeDeno {
			m.Entry = "main.ts"
		}
	}
	clean := path.Clean("/" + m.Entry)[1:]
	if clean != m.Entry || strings.HasPrefix(clean, "__omw") {
		return fmt.Errorf("%w：entry 必须是包内的相对路径", ErrManifestInvalid)
	}
	// deno serve loads a module whose default export has a fetch handler.
	if m.Runtime == RuntimeDeno && !slices.Contains([]string{".ts", ".js", ".mjs", ".mts", ".tsx", ".jsx"}, path.Ext(m.Entry)) {
		return fmt.Errorf("%w：Deno 应用的 entry 必须是 .ts 或 .js 模块", ErrManifestInvalid)
	}
	if m.Runtime == RuntimeStatic {
		if m.SPAFallback == nil {
			fallback := true
			m.SPAFallback = &fallback
		}
	}
	if m.HealthCheckPath == "" {
		m.HealthCheckPath = "/"
	}
	if !strings.HasPrefix(m.HealthCheckPath, "/") || strings.HasPrefix(m.HealthCheckPath, "//") {
		return fmt.Errorf("%w：healthCheckPath 必须以 / 开头", ErrManifestInvalid)
	}
	return nil
}

// Components binds both public entry points to the same immutable release.
type Components struct {
	Web *WebComponent `json:"web,omitempty"`
	API *APIComponent `json:"api,omitempty"`
}

type WebComponent struct {
	Type        string `json:"type"`
	Root        string `json:"root"`
	Entry       string `json:"entry"`
	SPAFallback bool   `json:"spaFallback"`
}

type APIComponent struct {
	Type            string `json:"type"`
	Image           string `json:"image"`
	Port            int    `json:"port"`
	HealthCheckPath string `json:"healthCheckPath"`
}

type StorageDeclaration struct {
	Kinds []string `json:"kinds"`
}

type UseDeclaration struct {
	AppID  string `json:"appId"`
	Mode   string `json:"mode"`
	Reason string `json:"reason"`
}

// ParseManifest decodes one complete package manifest, rejecting ambiguous version markers and duplicate keys.
func ParseManifest(raw []byte) (Manifest, error) {
	var m Manifest
	if !utf8.Valid(raw) {
		return m, ErrManifestInvalid
	}
	issues, err := strict_json.UnmarshalStrict(raw, &m)
	if err != nil {
		return m, fmt.Errorf("%w：%v", ErrManifestInvalid, err)
	}
	if len(issues) > 0 {
		return m, fmt.Errorf("%w：%v", ErrManifestInvalid, issues[0])
	}
	// Presence matters here: even null or empty legacy fields cannot select a second interpretation.
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return m, ErrManifestInvalid
	}
	if _, present := fields["schemaVersion"]; present {
		if m.SchemaVersion != SchemaV2 {
			return m, fmt.Errorf("%w：不支持的 schemaVersion", ErrManifestInvalid)
		}
		for _, k := range []string{"runtime", "entry", "spaFallback", "healthCheckPath"} {
			if fields[k] != nil {
				return m, fmt.Errorf("%w：v2 不支持顶层 %s", ErrManifestInvalid, k)
			}
		}
		var roles map[string]json.RawMessage
		if err := json.Unmarshal(fields["components"], &roles); err != nil {
			return m, fmt.Errorf("%w：需要声明 components", ErrManifestInvalid)
		}
		for role, value := range roles {
			if string(value) == "null" {
				return m, fmt.Errorf("%w：组件 %s 不能为空", ErrManifestInvalid, role)
			}
		}
	} else if fields["components"] != nil || fields["storage"] != nil || fields["uses"] != nil {
		return m, fmt.Errorf("%w：组件清单需要 schemaVersion 2", ErrManifestInvalid)
	}
	err = m.Normalize()
	return m, err
}

// validateComponents enforces the v2 roles, public paths and server-only declarations before resolving any image.
func (m Manifest) validateComponents() error {
	c := m.Components
	if c == nil || (c.Web == nil && c.API == nil) {
		return fmt.Errorf("%w：至少需要 web 或 api 组件", ErrManifestInvalid)
	}
	if web := c.Web; web != nil {
		for _, value := range []string{web.Root, web.Entry} {
			if !fs.ValidPath(value) || value == "." || strings.ContainsAny(value, "\\:\x00%?#") {
				return fmt.Errorf("%w：web.root 和 web.entry 必须是包内相对路径", ErrManifestInvalid)
			}
		}
		if web.Type != ComponentStatic || c.Route("/"+web.Entry) != RouteWeb {
			return fmt.Errorf("%w：web 必须为 static 且入口不能占用保留路径", ErrManifestInvalid)
		}
	}
	if api := c.API; api != nil {
		if api.Type != ComponentContainer || api.Port < 1 || api.Port > 65535 {
			return fmt.Errorf("%w：api 必须为 container 且端口为 1–65535", ErrManifestInvalid)
		}
		if _, err := name.ParseReference(api.Image, name.StrictValidation); err != nil {
			return fmt.Errorf("%w：image 需要完整仓库和标签或 SHA-256 摘要", ErrManifestInvalid)
		}
		health := api.HealthCheckPath
		if !strings.HasPrefix(health, "/") || health == "/" || path.Clean(health) != health || strings.ContainsAny(health, "\\%?# \t\r\n\x00") || under(health, PlatformPrefix) || under(health, ActionPrefix) {
			return fmt.Errorf("%w：healthCheckPath 需要独立的服务内绝对路径", ErrManifestInvalid)
		}
	} else if m.Storage != nil || len(m.Uses) > 0 || m.Resources != (Resources{}) {
		return fmt.Errorf("%w：storage、uses 和 resources 需要 api 组件", ErrManifestInvalid)
	}
	if r := m.Resources; (r.MemoryMiB != 0 && (r.MemoryMiB < 64 || r.MemoryMiB > 4096)) || (r.CPUMilli != 0 && (r.CPUMilli < 100 || r.CPUMilli > 4000)) || r.IdleMinutes < 0 || r.IdleMinutes > 1440 {
		return fmt.Errorf("%w：资源请求超出允许范围", ErrManifestInvalid)
	}
	if m.Storage != nil {
		seen := map[string]bool{}
		for _, kind := range m.Storage.Kinds {
			if seen[kind] || (kind != StorageNone && kind != StorageSQLite && kind != StoragePostgres) {
				return fmt.Errorf("%w：storage.kinds 无效或重复", ErrManifestInvalid)
			}
			seen[kind] = true
		}
		if len(seen) == 0 {
			return fmt.Errorf("%w：storage.kinds 不能为空", ErrManifestInvalid)
		}
	}
	uses := map[[2]string]bool{}
	for _, use := range m.Uses {
		key := [2]string{use.AppID, use.Mode}
		if !SlugPattern.MatchString(use.AppID) || !modePattern.MatchString(use.Mode) || strings.TrimSpace(use.Reason) == "" || uses[key] {
			return fmt.Errorf("%w：uses 引用无效或重复", ErrManifestInvalid)
		}
		uses[key] = true
	}
	return nil
}

// under matches a complete path segment, so /apix cannot select /api.
func under(p, prefix string) bool { return p == prefix || strings.HasPrefix(p, prefix+"/") }

// PublicPath separates reserved or ambiguous requests before any legacy or component routing.
func PublicPath(p string) RouteTarget {
	if !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") || strings.ContainsAny(p, "\\%\x00") || (p != "/" && path.Clean(p) != strings.TrimSuffix(p, "/")) || under(p, ActionPrefix) {
		return RouteDenied
	}
	if under(p, PlatformPrefix) {
		return RoutePlatform
	}
	return RoutePublic
}

// LegacyStaticPath applies the same rooted cleaning as ResolveStatic for old SPA links. Neither
// the raw nor the normalized path may alias a reserved namespace through dot segments.
func LegacyStaticPath(p string) RouteTarget {
	if under(p, ActionPrefix) || under(p, PlatformPrefix) || !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") {
		return PublicPath(p)
	}
	return PublicPath(path.Clean(p))
}

// Route resolves a decoded path before static fallback or container wake-up.
func (c Components) Route(p string) RouteTarget {
	if target := PublicPath(p); target != RoutePublic {
		return target
	}
	if c.API != nil {
		if under(p, c.API.HealthCheckPath) {
			return RouteDenied
		}
		if c.Web == nil || under(p, APIPrefix) {
			return RouteAPI
		}
	}
	return RouteWeb
}

// ImagePin identifies the selected image independently of the submitted tag.
type ImagePin struct {
	IndexDigest string `json:"indexDigest,omitempty"`
	ImageDigest string `json:"imageDigest,omitempty"`
	Platform    string `json:"platform,omitempty"`
}

// ComponentDigest binds the canonical v2 manifest to both independently built components and the selected node platform.
func ComponentDigest(manifest []byte, webDigest string, pin ImagePin) string {
	hash := sha256.New()
	fmt.Fprintf(hash, "%s\x00%s\x00%s\x00%s\x00%s", manifest, webDigest, pin.IndexDigest, pin.ImageDigest, pin.Platform)
	return fmt.Sprintf("%x", hash.Sum(nil))
}

// FileDigest preserves the legacy sorted path and content hash format. Component callers use web-relative paths.
func FileDigest(files map[string]string) string {
	hash := sha256.New()
	for _, name := range slices.Sorted(maps.Keys(files)) {
		fmt.Fprintf(hash, "%s\x00%s\n", name, files[name])
	}
	return fmt.Sprintf("%x", hash.Sum(nil))
}

// WebDigest rejects nonpublic files before computing the immutable identity of the static tree.
func (c Components) WebDigest(files map[string]string) (string, error) {
	if _, ok := files[c.Web.Entry]; !ok {
		return "", fmt.Errorf("%w：找不到 web 入口 %s", ErrManifestInvalid, c.Web.Entry)
	}
	for relative := range files {
		if c.Route("/"+relative) != RouteWeb || strings.HasPrefix(strings.ToLower(path.Base(relative)), ".env") {
			return "", fmt.Errorf("%w：文件 %q 不属于公开静态资源", ErrManifestInvalid, relative)
		}
	}
	return "sha256:" + FileDigest(files), nil
}
