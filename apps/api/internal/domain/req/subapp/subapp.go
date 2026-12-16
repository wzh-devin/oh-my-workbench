// Package subapp holds request bodies for the sub-app management API.
package subapp

import "github.com/devin/oh-my-workbench/api/internal/domain/appaction"

// AppIDRequest addresses an app by ID.
type AppIDRequest struct {
	ID int64 `uri:"id" binding:"required,gt=0"`
}

// DeploymentIDRequest addresses a deployment of an app.
type DeploymentIDRequest struct {
	ID           int64 `uri:"id" binding:"required,gt=0"`
	DeploymentID int64 `uri:"deploymentId" binding:"required,gt=0"`
}

// ReleaseIDRequest addresses a release of an app.
type ReleaseIDRequest struct {
	ID        int64 `uri:"id" binding:"required,gt=0"`
	ReleaseID int64 `uri:"releaseId" binding:"required,gt=0"`
}

// CreateAppRequest creates an app before its first release.
type CreateAppRequest struct {
	Slug    string `json:"slug" binding:"required,min=3,max=32"`
	Name    string `json:"name" binding:"required,max=60"`
	Summary string `json:"summary" binding:"max=200"`
}

// UpdateAppRequest renames an app.
type UpdateAppRequest struct {
	Name    string `json:"name" binding:"required,max=60"`
	Summary string `json:"summary" binding:"max=200"`
	Version int    `json:"version" binding:"required,gt=0"`
}

// ParseEnvRequest carries .env text to split into key/value pairs; nothing is stored.
type ParseEnvRequest struct {
	Text string `json:"text" binding:"max=65536"`
}

// TestDatabaseRequest checks a Postgres address. KeepCurrent tests the address saved in the latest config.
type TestDatabaseRequest struct {
	URL         string `json:"url" binding:"max=2000"`
	KeepCurrent bool   `json:"keepCurrent"`
}

// EnvValueRequest is one variable in a config. Secrets with Keep reuse the latest saved value.
type EnvValueRequest struct {
	Key    string `json:"key" binding:"required,max=64"`
	Stage  string `json:"stage" binding:"required,oneof=build runtime"`
	Secret bool   `json:"secret"`
	Value  string `json:"value" binding:"max=8192"`
	Keep   bool   `json:"keep"`
}

// StorageRequest chooses where a dynamic app keeps data.
type StorageRequest struct {
	Kind            string `json:"kind" binding:"required,oneof=none managed_sqlite postgres"`
	DatabaseURL     string `json:"databaseUrl" binding:"max=2000"`
	KeepDatabaseURL bool   `json:"keepDatabaseUrl"`
}

// ResourcesRequest limits a dynamic app's container.
type ResourcesRequest struct {
	MemoryMiB   int `json:"memoryMiB" binding:"omitempty,min=64,max=4096"`
	CPUMilli    int `json:"cpuMilli" binding:"omitempty,min=100,max=4000"`
	IdleMinutes int `json:"idleMinutes" binding:"min=0,max=1440"`
}

// ActionRequest opens or closes one declared action and may only tighten its effect.
type ActionRequest struct {
	Mode    string           `json:"mode" binding:"required,max=128"`
	Enabled bool             `json:"enabled"`
	Effect  appaction.Effect `json:"effect" binding:"required"`
}

// ConfigRequest is the full configuration a deployment uses.
type ConfigRequest struct {
	Env       []EnvValueRequest `json:"env" binding:"max=200,dive"`
	Storage   StorageRequest    `json:"storage"`
	Egress    []string          `json:"egress" binding:"max=50"`
	Resources ResourcesRequest  `json:"resources"`
	Actions   []ActionRequest   `json:"actions" binding:"max=100,dive"`
}

// DeployRequest deploys a release with a configuration.
type DeployRequest struct {
	ReleaseID int64         `json:"releaseId,string" binding:"required,gt=0"`
	Config    ConfigRequest `json:"config"`
}

// EventsRequest filters the event list.
type EventsRequest struct {
	Kind  string `form:"kind" binding:"omitempty,oneof=release config deploy health control"`
	Limit int    `form:"limit" binding:"omitempty,min=1,max=200"`
}

// AuthorizeRequest starts the browser handshake for an app subdomain.
type AuthorizeRequest struct {
	App    string `form:"app" binding:"required,max=32"`
	Return string `form:"return" binding:"max=2000"`
}
