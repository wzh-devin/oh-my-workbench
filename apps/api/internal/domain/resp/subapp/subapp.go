// Package subapp holds response bodies for the sub-app management API.
package subapp

import (
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// GatewayResponse describes where apps are served.
type GatewayResponse struct {
	Enabled bool   `json:"enabled"`
	Domain  string `json:"domain"`
}

// AppListResponse is the apps page.
type AppListResponse struct {
	Gateway GatewayResponse      `json:"gateway"`
	Items   []AppSummaryResponse `json:"items"`
}

// AppSummaryResponse is one row of the apps page.
type AppSummaryResponse struct {
	ID             int64                      `json:"id,string"`
	Slug           string                     `json:"slug"`
	Name           string                     `json:"name"`
	Summary        string                     `json:"summary"`
	Runtime        string                     `json:"runtime"`
	Status         string                     `json:"status"`
	URL            string                     `json:"url"`
	LiveRelease    int                        `json:"liveRelease"`
	LiveConfig     int                        `json:"liveConfig"`
	PendingRelease int                        `json:"pendingRelease"`
	Availability   *float64                   `json:"availability"`
	Requests24h    int64                      `json:"requests24h"`
	LastDeployment *DeploymentSummaryResponse `json:"lastDeployment"`
	Version        int                        `json:"version"`
	UpdatedAt      time.Time                  `json:"updatedAt"`
}

// DeploymentSummaryResponse is the latest deployment on the apps page.
type DeploymentSummaryResponse struct {
	Number    int       `json:"number"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
}

// AppDetailResponse is the header shared by the app tabs.
type AppDetailResponse struct {
	AppSummaryResponse
	LiveDeploymentID int64                   `json:"liveDeploymentId,string"`
	LiveManifest     *subapp_domain.Manifest `json:"liveManifest"`
	CreatedAt        time.Time               `json:"createdAt"`
}

// ReleaseResponse is one uploaded package.
type ReleaseResponse struct {
	WebDigest string `json:"webDigest,omitempty"`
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

// StorageResponse is the saved storage choice with the database address reduced to its host.
type StorageResponse struct {
	Kind         string `json:"kind"`
	DatabaseHost string `json:"databaseHost"`
}

// ActionSettingResponse is a saved action switch.
type ActionSettingResponse struct {
	Mode    string           `json:"mode"`
	Enabled bool             `json:"enabled"`
	Effect  appaction.Effect `json:"effect"`
}

// ConfigResponse is one saved configuration version.
type ConfigResponse struct {
	ID        int64                   `json:"id,string"`
	Number    int                     `json:"number"`
	Env       []EnvValueResponse      `json:"env"`
	Storage   StorageResponse         `json:"storage"`
	Egress    []string                `json:"egress"`
	Resources subapp_domain.Resources `json:"resources"`
	Actions   []ActionSettingResponse `json:"actions"`
	Live      bool                    `json:"live"`
	CreatedAt time.Time               `json:"createdAt"`
}

// DeployDraftResponse is what the wizard starts from.
type DeployDraftResponse struct {
	Release ReleaseResponse  `json:"release"`
	Base    *ConfigResponse  `json:"base"`
	Live    *ReleaseResponse `json:"live"`
	// RuntimeIssue says why this server cannot run the release's runtime; empty when it can.
	RuntimeIssue string `json:"runtimeIssue"`
}

// DeploymentStepResponse is one stage of a deployment.
type DeploymentStepResponse struct {
	Name     string `json:"name"`
	Status   string `json:"status"`
	Detail   string `json:"detail"`
	Duration int64  `json:"durationMs"`
}

// DeploymentResponse is one row of the deployment history.
type DeploymentResponse struct {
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

// EnvPairResponse is one parsed .env line.
type EnvPairResponse struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// DatabaseTestResponse is a successful connection check.
type DatabaseTestResponse struct {
	ServerVersion string `json:"serverVersion"`
	LatencyMs     int64  `json:"latencyMs"`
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

// LogsResponse is the recent output of a server app's container.
type LogsResponse struct {
	State     string            `json:"state"`
	StartedAt *time.Time        `json:"startedAt"`
	Lines     []LogLineResponse `json:"lines"`
}

// LogLineResponse is one line of container output with secrets masked.
type LogLineResponse struct {
	Time   time.Time `json:"time"`
	Stream string    `json:"stream"`
	Text   string    `json:"text"`
}
