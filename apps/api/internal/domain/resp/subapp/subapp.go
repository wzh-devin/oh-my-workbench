// Package subapp holds response bodies for the sub-app management API.
package subapp

import (
	"encoding/json"
	"time"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// GatewayResponse describes where apps are served.
type GatewayResponse struct {
	BuilderApps []string `json:"builderApps,omitempty"`
	Enabled     bool     `json:"enabled"`
	Domain      string   `json:"domain"`
}

// AppListResponse is the apps page.
type AppListResponse struct {
	Gateway GatewayResponse      `json:"gateway"`
	Items   []AppSummaryResponse `json:"items"`
}

// RuntimeLogsResponse carries the current deployment's sanitized output and any collection limitation.
type RuntimeLogsResponse struct {
	Lines        []subapp_domain.LogLine `json:"lines"`
	DeploymentID int64                   `json:"deploymentId,string,omitempty"`
	Notice       string                  `json:"notice,omitempty"`
}

// MonitorResponse pairs current deployment states with 24 consecutive hours ending at GeneratedAt.
type MonitorResponse struct {
	AppListResponse
	GeneratedAt time.Time               `json:"generatedAt"`
	Hours       map[int64][]CheckCounts `json:"hours"`
}

// CheckCounts distinguishes a missing sample from a failed check.
type CheckCounts struct {
	Total  int64 `json:"total"`
	Passed int64 `json:"passed"`
}

// AppSummaryResponse is one row of the apps page.
type AppSummaryResponse struct {
	LiveVersion      string                     `json:"liveVersion"`
	PendingVersion   string                     `json:"pendingVersion"`
	Icon             string                     `json:"icon,omitempty"`
	ActiveBuildPhase string                     `json:"activeBuildPhase,omitempty"`
	System           bool                       `json:"system,omitempty"`
	ID               int64                      `json:"id,string"`
	Slug             string                     `json:"slug"`
	Name             string                     `json:"name"`
	Summary          string                     `json:"summary"`
	Status           string                     `json:"status"`
	URL              string                     `json:"url"`
	LiveRelease      int                        `json:"liveRelease"`
	LiveConfig       int                        `json:"liveConfig"`
	PendingRelease   int                        `json:"pendingRelease"`
	Availability     *float64                   `json:"availability"`
	Requests24h      int64                      `json:"requests24h"`
	LastCheckedAt    *time.Time                 `json:"lastCheckedAt"`
	StatusDetail     string                     `json:"statusDetail"`
	LastDeployment   *DeploymentSummaryResponse `json:"lastDeployment"`
	Version          int                        `json:"version"`
	UpdatedAt        time.Time                  `json:"updatedAt"`
}

// DeploymentSummaryResponse is the latest deployment on the apps page.
type DeploymentSummaryResponse struct {
	Phase     string    `json:"phase,omitempty"`
	Number    int       `json:"number"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
}

// AppDetailResponse is the header shared by the app tabs.
type AppDetailResponse struct {
	NextReleaseVersion string          `json:"nextReleaseVersion"`
	LiveReleaseID      int64           `json:"liveReleaseId,string,omitempty"`
	BuildEnabled       bool            `json:"buildEnabled,omitempty"`
	BuildSource        json.RawMessage `json:"buildSource,omitempty"`
	LiveRevision       string          `json:"liveRevision,omitempty"`
	Project            json.RawMessage `json:"project,omitempty"`
	CatalogReleaseID   *int64          `json:"catalogReleaseId,string,omitempty"`
	AppSummaryResponse
	LiveDeploymentID int64                   `json:"liveDeploymentId,string"`
	LiveManifest     *subapp_domain.Manifest `json:"liveManifest"`
	CreatedAt        time.Time               `json:"createdAt"`
}

// ReleaseResponse is one uploaded package.
type ReleaseResponse struct {
	Version    string          `json:"version"`
	Provenance json.RawMessage `json:"provenance,omitempty"`
	WebDigest  string          `json:"webDigest,omitempty"`
	subapp_domain.ImagePin
	ID        int64                  `json:"id,string"`
	Number    int                    `json:"number"`
	Digest    string                 `json:"digest"`
	SizeBytes int64                  `json:"sizeBytes"`
	FileCount int                    `json:"fileCount"`
	Manifest  subapp_domain.Manifest `json:"manifest"`
	Source    string                 `json:"source"`
	Live      bool                   `json:"live"`
	CreatedAt time.Time              `json:"createdAt"`
}

// EnvValueResponse is a saved variable; secret values never leave the server.
type EnvValueResponse struct {
	Key      string `json:"key"`
	Stage    string `json:"stage"`
	Secret   bool   `json:"secret"`
	Value    string `json:"value"`
	HasValue bool   `json:"hasValue"`
}

// ConfigResponse is one saved configuration version.
type ConfigResponse struct {
	Scopes    []string                 `json:"scopes"`
	Uses      []subapp_domain.UseGrant `json:"uses"`
	ReleaseID int64                    `json:"releaseId,string"`
	ID        int64                    `json:"id,string"`
	Number    int                      `json:"number"`
	Env       []EnvValueResponse       `json:"env"`
	Egress    []string                 `json:"egress"`
	Resources subapp_domain.Resources  `json:"resources"`
	Live      bool                     `json:"live"`
	CreatedAt time.Time                `json:"createdAt"`
}

// DeployDraftResponse binds the editor to a registered release.
type DeployDraftResponse struct {
	DraftSettings
	LiveDeploymentID int64            `json:"liveDeploymentId,string"`
	Release          ReleaseResponse  `json:"release"`
	Live             *ReleaseResponse `json:"live"`
}

// BuildDraftResponse identifies a source snapshot before a release exists.
type BuildDraftResponse struct {
	DraftSettings
	Revision string                 `json:"revision"`
	Manifest subapp_domain.Manifest `json:"manifest"`
	Reuse    bool                   `json:"reuse"`
}

// DraftSettings contains the editable baseline without exposing saved secrets.
type DraftSettings struct {
	AvailableUses []subapp_domain.UseGrant `json:"availableUses"`
	Base          *ConfigResponse          `json:"base"`
	Defaults      subapp_domain.Resources  `json:"defaults"`
	RuntimeIssue  string                   `json:"runtimeIssue"`
}

// DeploymentStepResponse is one stage of a deployment.
type DeploymentStepResponse struct {
	Console  []subapp_domain.LogLine `json:"console,omitempty"`
	Name     string                  `json:"name"`
	Status   string                  `json:"status"`
	Detail   string                  `json:"detail"`
	Duration int64                   `json:"durationMs"`
}

// DeploymentResponse is one row of the deployment history.
type DeploymentResponse struct {
	ReleaseVersion       string                   `json:"releaseVersion"`
	PreviousDeploymentID *int64                   `json:"previousDeploymentId,string,omitempty"`
	DesiredRouteVersion  string                   `json:"desiredRouteVersion,omitempty"`
	Phase                string                   `json:"phase,omitempty"`
	Recovery             string                   `json:"recovery,omitempty"`
	ID                   int64                    `json:"id,string"`
	Number               int                      `json:"number"`
	Status               string                   `json:"status"`
	Trigger              string                   `json:"trigger"`
	ReleaseNumber        int                      `json:"releaseNumber"`
	ConfigNumber         int                      `json:"configNumber"`
	RollbackOf           int                      `json:"rollbackOf"`
	Steps                []DeploymentStepResponse `json:"steps"`
	Error                string                   `json:"error"`
	DeployedBy           string                   `json:"deployedBy"`
	CreatedAt            time.Time                `json:"createdAt"`
	FinishedAt           *time.Time               `json:"finishedAt"`
}

// HealthCheckResponse is one check result.
type HealthCheckResponse struct {
	OK        bool      `json:"ok"`
	LatencyMs int       `json:"latencyMs"`
	Detail    string    `json:"detail"`
	CheckedAt time.Time `json:"checkedAt"`
}

// TrafficBucketResponse is one hour of gateway traffic.
type TrafficBucketResponse struct {
	Bucket       time.Time `json:"bucket"`
	Requests     int64     `json:"requests"`
	ClientErrors int64     `json:"clientErrors"`
	ServerErrors int64     `json:"serverErrors"`
	AvgLatencyMs float64   `json:"avgLatencyMs"`
	MaxLatencyMs int       `json:"maxLatencyMs"`
}

// HealthResponse is the overview tab.
type HealthResponse struct {
	// GeneratedAt anchors the 24-hour window, so clients chart server hours rather than their own clock.
	GeneratedAt time.Time `json:"generatedAt"`
	// Instance is the container state of a server app: none, running or sleeping.
	Instance      string                  `json:"instance"`
	InstanceSince *time.Time              `json:"instanceSince"`
	Availability  *float64                `json:"availability"`
	Requests      int64                   `json:"requests"`
	ErrorRate     *float64                `json:"errorRate"`
	AvgLatencyMs  *float64                `json:"avgLatencyMs"`
	MaxLatencyMs  int                     `json:"maxLatencyMs"`
	CheckCounts   CheckCounts             `json:"checkCounts"`
	Checks        []HealthCheckResponse   `json:"checks"`
	Traffic       []TrafficBucketResponse `json:"traffic"`
	Events        []EventResponse         `json:"events"`
}

// EventResponse is one entry on the events tab.
type EventResponse struct {
	ID        int64     `json:"id,string"`
	Kind      string    `json:"kind"`
	Level     string    `json:"level"`
	Message   string    `json:"message"`
	CreatedAt time.Time `json:"createdAt"`
}

// MarketEntryResponse exposes the registered local page without disclosing executable actions.
type MarketEntryResponse struct {
	Summary         string            `json:"summary,omitempty"`
	Icon            string            `json:"icon,omitempty"`
	System          bool              `json:"system,omitempty"`
	Deployment      string            `json:"deployment,omitempty"`
	Capabilities    map[string]string `json:"capabilities,omitempty"`
	ID              string            `json:"id"`
	Name            string            `json:"name"`
	Href            string            `json:"href"`
	Enabled         bool              `json:"enabled"`
	External        bool              `json:"external,omitempty"`
	Installation    string            `json:"installation,omitempty"`
	Version         string            `json:"version,omitempty"`
	Digest          string            `json:"digest,omitempty"`
	InstalledDigest string            `json:"installedDigest,omitempty"`
	ReleaseID       string            `json:"releaseId,omitempty"`
	Published       bool              `json:"published,omitempty"`
}
