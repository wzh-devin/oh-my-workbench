package subapp

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"strings"
	"unicode/utf8"

	strict_json "sigs.k8s.io/json"
)

// SystemBundle describes a pinned ZIP. The installation field identifies the bundle across versions.
type SystemBundle struct {
	Installation int64  `json:"installation,string"`
	Version      string `json:"version"`
	SHA256       string `json:"sha256"`
}

// Project describes the source contract. The platform owns image identity, releases and grants.
type Project struct {
	Template      string             `json:"template,omitempty"`
	Icon          string             `json:"icon,omitempty"`
	Scopes        []ScopeDeclaration `json:"scopes,omitempty"`
	Actions       []ActionDecl       `json:"actions,omitempty"`
	Uses          []UseDeclaration   `json:"uses,omitempty"`
	SchemaVersion int                `json:"schemaVersion"`
	ID            string             `json:"id"`
	Name          string             `json:"name"`
	Description   string             `json:"description"`
	Navigation    *Navigation        `json:"navigation"`
	Build         struct {
		Dockerfile string `json:"dockerfile"`
		Context    string `json:"context"`
	} `json:"build"`
	Runtime struct {
		Port            int    `json:"port"`
		HealthCheckPath string `json:"healthCheckPath"`
	} `json:"runtime"`
	Env []struct {
		Key         string `json:"key"`
		Required    bool   `json:"required"`
		Secret      bool   `json:"secret"`
		Description string `json:"description"`
	} `json:"env"`
}

// ParseProject checks static and container project declarations before reading their assets.
func ParseProject(raw []byte) (Project, error) {
	var p Project
	p.Build.Context, p.Build.Dockerfile = ".", "Dockerfile"
	var fields map[string]any
	if len(raw) > 1<<20 || !utf8.Valid(raw) || json.Unmarshal(raw, &fields) != nil || !validFields(fields) {
		return p, fmt.Errorf("omw.json 格式无效")
	}
	issues, err := strict_json.UnmarshalStrict(raw, &p)
	if err != nil {
		return p, fmt.Errorf("omw.json: %w", err)
	}
	if len(issues) > 0 {
		return p, fmt.Errorf("omw.json: %w", issues[0])
	}
	if !SlugPattern.MatchString(p.ID) || ReservedSlugs[p.ID] || strings.Contains(p.ID, "--") || utf8.RuneCountInString(p.Description) > 200 {
		return p, fmt.Errorf("omw.json 应用标识或简介无效")
	}
	if _, declared := fields["icon"]; declared && !lucideIcons[p.Icon] {
		file := strings.TrimPrefix(p.Icon, "./")
		if !fs.ValidPath(file) || !strings.HasSuffix(file, ".png") || strings.ContainsAny(file, "\\:\x00%?#") {
			return p, fmt.Errorf("omw.json 的 icon 必须是受支持的 Lucide 图标或项目内的 PNG 相对路径")
		}
	}
	p.Name = strings.TrimSpace(p.Name)
	if p.SchemaVersion != SchemaVersion || p.Name == "" || utf8.RuneCountInString(p.Name) > 60 || (p.Template != "" && p.Template != TemplateStatic) {
		return p, fmt.Errorf("omw.json 版本、名称或模板无效")
	}
	if p.Template == TemplateStatic {
		for key := range fields {
			switch key {
			case "schemaVersion", "id", "name", "description", "icon", "template", "navigation":
			default:
				return p, fmt.Errorf("静态项目不支持字段 %s", key)
			}
		}
		if p.Navigation != nil && p.Navigation.Path != "/" {
			return p, fmt.Errorf("静态项目入口必须为 /")
		}
	}
	return p, nil
}

// Manifest maps source settings to the same runtime contract used by uploaded releases.
func (p Project) Manifest(image string) (Manifest, error) {
	if len(p.Actions) > 0 && len(p.Scopes) == 0 {
		return Manifest{}, fmt.Errorf("%w：声明操作时必须提供 scopes 和 requires", ErrManifestInvalid)
	}
	api := &APIComponent{Type: ComponentContainer, Image: image, Port: p.Runtime.Port, HealthCheckPath: p.Runtime.HealthCheckPath}
	m := Manifest{Icon: p.Icon, Scopes: p.Scopes, Actions: p.Actions, Uses: p.Uses, SchemaVersion: p.SchemaVersion, Name: p.Name, Description: p.Description, Navigation: p.Navigation, Components: &Components{API: api}, DeploymentEgress: true}
	for _, v := range p.Env {
		m.Env = append(m.Env, EnvDeclaration{Key: v.Key, Secret: v.Secret, Required: v.Required, Description: v.Description, Stage: StageRuntime})
	}
	// An image may supply the action list after the build. Validate its scope references
	// on the complete manifest before the bundle can be published.
	err := m.normalize(len(m.Actions) == 0)
	return m, err
}
