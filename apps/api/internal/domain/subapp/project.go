package subapp

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	strict_json "sigs.k8s.io/json"
)

// SystemBundle binds a platform-managed installation to a versioned ZIP and its digest.
type SystemBundle struct {
	Installation int64  `json:"installation,string"`
	Version      string `json:"version"`
	SHA256       string `json:"sha256"`
}

// Project describes the source contract. The platform owns image identity, releases and grants.
type Project struct {
	SchemaVersion int         `json:"schemaVersion"`
	ID            string      `json:"id"`
	Name          string      `json:"name"`
	Description   string      `json:"description"`
	Navigation    *Navigation `json:"navigation"`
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

// ParseProject checks the developer-supplied fields before Docker can receive any project files.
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
	p.Name = strings.TrimSpace(p.Name)
	return p, nil
}

// Manifest maps source settings to the same runtime contract used by uploaded releases.
func (p Project) Manifest(image string) (Manifest, error) {
	api := &APIComponent{Type: ComponentContainer, Image: image, Port: p.Runtime.Port, HealthCheckPath: p.Runtime.HealthCheckPath}
	m := Manifest{SchemaVersion: p.SchemaVersion, Name: p.Name, Navigation: p.Navigation, Components: &Components{API: api}, DeploymentEgress: true}
	for _, v := range p.Env {
		m.Env = append(m.Env, EnvDeclaration{Key: v.Key, Secret: v.Secret, Required: v.Required, Description: v.Description, Stage: StageRuntime})
	}
	return m, m.normalize()
}
