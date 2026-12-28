package subapp

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image/png"
	"io/fs"
	"maps"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/google/go-containerregistry/pkg/name"
	"github.com/google/jsonschema-go/jsonschema"
	strict_json "sigs.k8s.io/json"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
)

var (
	privateFile = regexp.MustCompile(`^(id_rsa|id_ed25519)$|\.(pem|key|sql|dump|db|sqlite3?|p12|backup)(\.(gz|bz2|xz|zip|zst))?$`)
	// SlugPattern is one DNS label; the app is served at <slug>.<SUB_APP_DOMAIN>.
	SlugPattern   = regexp.MustCompile(`^[a-z][a-z0-9-]{1,30}[a-z0-9]$`)
	envKeyPattern = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,63}$`)
	modePattern   = regexp.MustCompile(`^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`)
	hostPattern   = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+:[0-9]{1,5}$`)
)

// ReservedSlugs cannot be used as app subdomains.
var ReservedSlugs = map[string]bool{"www": true, "api": true, "app": true, "apps": true, "admin": true, "static": true, "omw": true}

// actionEffects enumerates the risk levels supported by the dispatcher.
var actionEffects = []appaction.Effect{appaction.Read, appaction.Sensitive, appaction.Upload, appaction.Write, appaction.Destructive}

// Manifest is manifest.json at the root of a release.
type Manifest struct {
	Description      string             `json:"description,omitempty"`
	Icon             string             `json:"icon,omitempty"`
	SchemaVersion    int                `json:"schemaVersion"`
	Components       *Components        `json:"components"`
	Navigation       *Navigation        `json:"navigation,omitempty"`
	Uses             []UseDeclaration   `json:"uses,omitempty"`
	Name             string             `json:"name"`
	Env              []EnvDeclaration   `json:"env,omitempty"`
	DeploymentEgress bool               `json:"deploymentEgress,omitempty"`
	Egress           []string           `json:"egress,omitempty"`
	Resources        Resources          `json:"resources,omitzero"`
	Scopes           []ScopeDeclaration `json:"scopes,omitempty"`
	Actions          []ActionDecl       `json:"actions,omitempty"`
}

// ScopeDeclaration describes a permission local to one installation.
type ScopeDeclaration struct {
	Name        string `json:"name"`
	Title       string `json:"title"`
	Description string `json:"description,omitempty"`
}

// Navigation declares the optional in-app page shown in the workbench.
type Navigation struct {
	Path string `json:"path"`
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
	MaxManifestBytes = 1 << 20
	MaxReleaseBytes  = 200 << 20
	MaxFileBytes     = 50 << 20
	MaxEnvVariables  = 200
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
	Capability     string           `json:"capability,omitempty"`
	Requires       []string         `json:"requires,omitempty"`
	Input          map[string]any   `json:"input,omitempty"`
	MaxResultBytes int              `json:"maxResultBytes,omitempty"`
	Preload        bool             `json:"preload,omitempty"`
	Mode           string           `json:"mode"`
	Title          string           `json:"title"`
	Description    string           `json:"description,omitempty"`
	Effect         appaction.Effect `json:"effect"`
}

// Contract returns the authorization-relevant parts of an operation independently of its display text.
func (a ActionDecl) Contract() ActionDecl {
	a.Title, a.Description = "", ""
	a.Requires = slices.Sorted(slices.Values(a.Requires))
	return a
}

// Compile resolves the same schema for publication and input validation without a remote loader.
func (a ActionDecl) Compile() (string, *jsonschema.Resolved, error) {
	raw, err := json.Marshal(a.Input)
	if err != nil {
		return "", nil, err
	}
	var schema jsonschema.Schema
	if err := json.Unmarshal(raw, &schema); err != nil {
		return "", nil, err
	}
	resolved, err := schema.Resolve(nil)
	return string(raw), resolved, err
}

// ValidateIcon admits only bundled glyphs and bounded PNGs without a network dependency.
func ValidateIcon(icon string) error {
	if icon == "" || lucideIcons[icon] {
		return nil
	}
	data, ok := strings.CutPrefix(icon, IconPNGPrefix)
	if !ok || len(data) > base64.StdEncoding.EncodedLen(MaxIconBytes) || strings.ContainsAny(data, "\r\n") {
		return fmt.Errorf("%w：icon 必须是受支持的 Lucide 图标或不超过 32 KiB 的 PNG", ErrManifestInvalid)
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(data)
	if err != nil || len(raw) > MaxIconBytes {
		return fmt.Errorf("%w：icon 的 PNG 编码或大小无效", ErrManifestInvalid)
	}
	// Bound the decoded pixel buffer before checking the entire file for corruption.
	cfg, err := png.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width != cfg.Height || cfg.Width > MaxIconSide {
		return fmt.Errorf("%w：icon 必须是边长不超过 256 像素的正方形 PNG", ErrManifestInvalid)
	}
	reader := bytes.NewReader(raw)
	if _, err := png.Decode(reader); err != nil || reader.Len() != 0 {
		return fmt.Errorf("%w：icon 的 PNG 文件无效", ErrManifestInvalid)
	}
	return nil
}

// normalize validates declarations, allowing only source projects to defer action bindings to image labels.
func (m *Manifest) normalize(pendingActions bool) error {
	m.Name = strings.TrimSpace(m.Name)
	if m.Name == "" || len([]rune(m.Name)) > 60 {
		return fmt.Errorf("%w：name 需要 1–60 个字符", ErrManifestInvalid)
	}
	if m.SchemaVersion != SchemaVersion {
		return fmt.Errorf("%w：schemaVersion 必须为 1", ErrManifestInvalid)
	}
	if utf8.RuneCountInString(m.Description) > 200 {
		return fmt.Errorf("%w：description 不能超过 200 个字符", ErrManifestInvalid)
	}
	m.Description = strings.TrimSpace(m.Description)
	if err := ValidateIcon(m.Icon); err != nil {
		return err
	}
	if err := m.validateComponents(); err != nil {
		return err
	}
	if m.DeploymentEgress && (m.Components.API == nil || len(m.Egress) > 0) {
		return fmt.Errorf("%w：部署时授权仅适用于未声明固定出口的服务", ErrManifestInvalid)
	}
	if len(m.Env) > MaxEnvVariables || len(m.Actions) > 100 || len(m.Egress) > MaxEgressTargets {
		return fmt.Errorf("%w：声明数量超限", ErrManifestInvalid)
	}
	static := m.Components.API == nil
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
		if item.Key == DatabaseURL && !item.Secret {
			return fmt.Errorf("%w：DATABASE_URL 必须是服务端密钥", ErrManifestInvalid)
		}
		if static && item.Stage != StageBuild {
			return fmt.Errorf("%w：静态应用只能声明构建期变量（%s）", ErrManifestInvalid, item.Key)
		}
	}
	hosts := map[string]bool{}
	for _, host := range m.Egress {
		if hosts[host] || !ValidEgressHost(host) {
			return fmt.Errorf("%w：出口 %q 无效或重复", ErrManifestInvalid, host)
		}
		hosts[host] = true
	}
	if len(m.Scopes) > 100 {
		return fmt.Errorf("%w：最多声明 100 个权限范围", ErrManifestInvalid)
	}
	scopes := map[string]bool{}
	for _, scope := range m.Scopes {
		if _, duplicate := scopes[scope.Name]; duplicate || len(scope.Name) > 128 || !modePattern.MatchString(scope.Name) || strings.TrimSpace(scope.Title) == "" {
			return fmt.Errorf("%w：权限范围 %q 无效或重复", ErrManifestInvalid, scope.Name)
		}
		scopes[scope.Name] = false
	}
	modes := map[string]bool{}
	capabilities := map[string]bool{}
	for i := range m.Actions {
		action := &m.Actions[i]
		if len(action.Mode) > 128 || !modePattern.MatchString(action.Mode) || modes[action.Mode] {
			return fmt.Errorf("%w：action %q 无效或重复", ErrManifestInvalid, action.Mode)
		}
		modes[action.Mode] = true
		if name := action.Capability; name != "" {
			if len(action.Requires) == 0 || len(name) > 128 || !modePattern.MatchString(name) || capabilities[name] {
				return fmt.Errorf("%w：能力 %q 未绑定权限、无效或重复", ErrManifestInvalid, name)
			}
			capabilities[name] = true
		}
		if (len(scopes) > 0 || action.Requires != nil) && len(action.Requires) == 0 {
			return fmt.Errorf("%w：操作 %s 缺少权限范围", ErrManifestInvalid, action.Mode)
		}
		required := map[string]bool{}
		for _, name := range action.Requires {
			if _, declared := scopes[name]; !declared || required[name] {
				return fmt.Errorf("%w：操作 %s 引用了未声明或重复的权限 %q", ErrManifestInvalid, action.Mode, name)
			}
			required[name] = true
			scopes[name] = true
		}

		if action.MaxResultBytes < 0 || action.MaxResultBytes > 1<<20 {
			return fmt.Errorf("%w：action %s 结果上限无效", ErrManifestInvalid, action.Mode)
		}
		if action.MaxResultBytes == 0 {
			action.MaxResultBytes = 64 << 10
		}
		if action.Preload && action.Effect != appaction.Read {
			return fmt.Errorf("%w：只能预载只读 action", ErrManifestInvalid)
		}
		if action.Input["type"] != "object" {
			return fmt.Errorf("%w：action %s 需要对象类型的 input", ErrManifestInvalid, action.Mode)
		}
		if _, _, err := action.Compile(); err != nil {
			return fmt.Errorf("%w：action %s 的 input Schema 无效", ErrManifestInvalid, action.Mode)
		}
		if !slices.Contains(actionEffects, action.Effect) || strings.TrimSpace(action.Title) == "" {
			return fmt.Errorf("%w：action %s 需要 title 和有效的 effect", ErrManifestInvalid, action.Mode)
		}
	}
	for name, used := range scopes {
		if !used && !pendingActions {
			return fmt.Errorf("%w：权限范围 %s 未被任何操作使用", ErrManifestInvalid, name)
		}
	}
	if static && (len(m.Egress) > 0 || len(m.Actions) > 0) {
		return fmt.Errorf("%w：静态应用不能声明 egress 或 actions", ErrManifestInvalid)
	}
	return nil
}

// ConfigEnv appends custom keys to the declaration order without changing the release.
// The controller and deployment node must agree on which keys may reach a container.
func (m Manifest) ConfigEnv(keys []string) ([]EnvDeclaration, error) {
	declared := make(map[string]bool, len(m.Env))
	for _, decl := range m.Env {
		declared[decl.Key] = true
	}
	fields := slices.Clip(m.Env)
	for _, key := range keys {
		if declared[key] {
			continue
		}
		if !ValidEnvKey(key) {
			return nil, fmt.Errorf("%w：变量名无效或为平台保留", ErrInvalid)
		}
		if len(fields) >= MaxEnvVariables {
			return nil, fmt.Errorf("%w：环境变量不能超过 %d 个", ErrInvalid, MaxEnvVariables)
		}
		field := EnvDeclaration{Key: key, Stage: StageRuntime, Secret: key == DatabaseURL}
		if m.Components.API == nil {
			if field.Secret {
				return nil, fmt.Errorf("%w：静态应用不能设置 DATABASE_URL", ErrInvalid)
			}
			field.Stage = StageBuild
		}
		fields = append(fields, field)
	}
	return fields, nil
}

// ValidEnvKey reports whether a key may be set by an app config.
func ValidEnvKey(key string) bool {
	return envKeyPattern.MatchString(key) && key != "PORT" && !strings.HasPrefix(key, "OMW_")
}

// ValidEgressHost reports whether a host:port entry is well formed.
func ValidEgressHost(host string) bool {
	_, port, _ := strings.Cut(host, ":")
	n, err := strconv.ParseUint(port, 10, 16)
	return err == nil && BusinessPort(uint16(n)) && port[0] != '0' && hostPattern.MatchString(host)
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

// UseGrant records an explicit capability for one installed target and exact effective contract.
type UseGrant struct {
	AppID          string           `json:"appId" binding:"required,max=32"`
	InstallationID int64            `json:"installationId,string" binding:"required,gt=0"`
	Mode           string           `json:"mode" binding:"required,max=128"`
	Contract       string           `json:"contract" binding:"required,len=64,hexadecimal"`
	Effect         appaction.Effect `json:"effect" binding:"required"`
}

type UseDeclaration struct {
	AppID  string `json:"appId"`
	Mode   string `json:"mode"`
	Reason string `json:"reason"`
}

// ParseManifest decodes one complete package manifest, rejecting ambiguous version markers and duplicate keys.
func ParseManifest(raw []byte) (Manifest, error) {
	var m Manifest
	if len(raw) > MaxManifestBytes || !utf8.Valid(raw) {
		return m, ErrManifestInvalid
	}
	issues, err := strict_json.UnmarshalStrict(raw, &m)
	if err != nil {
		return m, fmt.Errorf("%w：%v", ErrManifestInvalid, err)
	}
	if len(issues) > 0 {
		return m, fmt.Errorf("%w：%v", ErrManifestInvalid, issues[0])
	}
	// The typed decoder maps null to zero values. Only the nested JSON Schema may contain literal nulls.
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil || fields["icon"] == "" || !validFields(fields) {
		return m, ErrManifestInvalid
	}
	err = m.normalize(false)
	return m, err
}

// validFields distinguishes omitted defaults from explicit invalid values in protocol objects.
func validFields(value any) bool {
	switch v := value.(type) {
	case nil:
		return false
	case []any:
		for _, child := range v {
			if !validFields(child) {
				return false
			}
		}
	case map[string]any:
		for key, child := range v {
			if key == "input" {
				continue
			}
			if (key == "cpuMilli" || key == "memoryMiB" || key == "maxResultBytes") && child == float64(0) {
				return false
			}
			if !validFields(child) {
				return false
			}
		}
	}
	return true
}

// validateComponents enforces component roles, public paths and server-only declarations before resolving any image.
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
		if ref, err := name.ParseReference(api.Image, name.StrictValidation); err != nil || !strings.Contains(api.Image, "/") || strings.ContainsAny(api.Image, " \t\n") || (strings.Contains(api.Image, "@") && !strings.HasSuffix(api.Image, "@"+ref.Identifier())) {
			return fmt.Errorf("%w：image 需要完整仓库和标签或 SHA-256 摘要", ErrManifestInvalid)
		}
		health := api.HealthCheckPath
		if PublicPath(health) != RoutePublic || health == "/" || path.Clean(health) != health || (c.Web != nil && health == APIPrefix) {
			return fmt.Errorf("%w：healthCheckPath 需要独立的服务内绝对路径", ErrManifestInvalid)
		}
	} else if len(m.Uses) > 0 || m.Resources != (Resources{}) {
		return fmt.Errorf("%w：uses 和 resources 需要 api 组件", ErrManifestInvalid)
	}
	if r := m.Resources; (r.MemoryMiB != 0 && (r.MemoryMiB < 64 || r.MemoryMiB > 4096)) || (r.CPUMilli != 0 && (r.CPUMilli < 100 || r.CPUMilli > 4000)) || r.IdleMinutes < 0 || r.IdleMinutes > 1440 {
		return fmt.Errorf("%w：资源请求超出允许范围", ErrManifestInvalid)
	}
	if nav := m.Navigation; nav != nil {
		target := c.Route(nav.Path)
		if target != RouteWeb && (target != RouteAPI || c.Web != nil) {
			return fmt.Errorf("%w：navigation.path 需要公开页面路径", ErrManifestInvalid)
		}
	}
	if len(m.Uses) > 100 {
		return fmt.Errorf("%w：uses 最多 100 项", ErrManifestInvalid)
	}
	uses := map[[2]string]bool{}
	for _, use := range m.Uses {
		key := [2]string{use.AppID, use.Mode}
		if len(use.Mode) > 128 || !SlugPattern.MatchString(use.AppID) || !modePattern.MatchString(use.Mode) || strings.TrimSpace(use.Reason) == "" || uses[key] {
			return fmt.Errorf("%w：uses 引用无效或重复", ErrManifestInvalid)
		}
		uses[key] = true
	}
	return nil
}

// under matches a complete path segment, so /apix cannot select /api.
func under(p, prefix string) bool { return p == prefix || strings.HasPrefix(p, prefix+"/") }

// PublicPath separates reserved or ambiguous requests before component routing.
func PublicPath(p string) RouteTarget {
	if strings.IndexFunc(p, unicode.IsControl) >= 0 || strings.IndexFunc(p, unicode.IsSpace) >= 0 || !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") || strings.ContainsAny(p, "\\%?# \t\r\n\x00") || (p != "/" && path.Clean(p) != strings.TrimSuffix(p, "/")) || under(p, ActionPrefix) {
		return RouteDenied
	}
	if under(p, PlatformPrefix) {
		return RoutePlatform
	}
	return RoutePublic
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

// ComponentDigest binds the canonical manifest to both independently built components and the selected node platform.
func ComponentDigest(manifest []byte, webDigest string, pin ImagePin) string {
	hash := sha256.New()
	fmt.Fprintf(hash, "%s\x00%s\x00%s\x00%s\x00%s", manifest, webDigest, pin.IndexDigest, pin.ImageDigest, pin.Platform)
	return fmt.Sprintf("%x", hash.Sum(nil))
}

// FileDigest hashes web-relative paths and content hashes in a stable order.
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
		base := strings.ToLower(path.Base(relative))
		if c.Route("/"+relative) != RouteWeb || strings.Contains("/"+strings.ToLower(relative), "/.env") || privateFile.MatchString(base) {
			return "", fmt.Errorf("%w：文件 %q 不属于公开静态资源", ErrManifestInvalid, relative)
		}
	}
	return "sha256:" + FileDigest(files), nil
}

// ValidateGrants rejects unknown and duplicate names at configuration and publication boundaries.
func (m Manifest) ValidateGrants(grants []string) error {
	available := make(map[string]bool, len(m.Scopes))
	for _, scope := range m.Scopes {
		available[scope.Name] = true
	}
	for _, name := range grants {
		if !available[name] {
			return fmt.Errorf("%w：权限范围 %q 未声明或重复", ErrInvalid, name)
		}
		delete(available, name)
	}
	return nil
}

// Granted requires the complete set declared by the application for this operation.
func (a ActionDecl) Granted(scopes []string) bool {
	if len(a.Requires) == 0 {
		return false
	}
	for _, name := range a.Requires {
		if !slices.Contains(scopes, name) {
			return false
		}
	}
	return true
}
