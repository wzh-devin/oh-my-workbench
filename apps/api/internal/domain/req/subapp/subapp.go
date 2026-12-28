// Package subapp holds request bodies for the sub-app management API.
package subapp

import (
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// AppIDRequest addresses an app by ID.
type AppIDRequest struct {
	ID int64 `uri:"id" binding:"required,gt=0"`
}

// ReleaseIDRequest addresses a release of an app.
type ReleaseIDRequest struct {
	ID        int64 `uri:"id" binding:"required,gt=0"`
	ReleaseID int64 `uri:"releaseId" binding:"required,gt=0"`
}

// CreateAppRequest creates an app before its first release.
type CreateAppRequest struct {
	Template    string `json:"template" binding:"omitempty,oneof=static node,excluded_with=WorkspaceID"`
	WorkspaceID int64  `json:"workspaceId,string,omitempty" binding:"omitempty,gt=0"`
	Slug        string `json:"slug" binding:"required,min=3,max=32"`
	Name        string `json:"name" binding:"required,max=60"`
	Summary     string `json:"summary" binding:"max=200"`
}

// UpdateAppRequest renames an app.
type UpdateAppRequest struct {
	Name    string `json:"name" binding:"required,max=60"`
	Summary string `json:"summary" binding:"max=200"`
	Version int    `json:"version" binding:"required,gt=0"`
}

// EnvValueRequest allows only custom variables to opt into secret storage.
type EnvValueRequest struct {
	Key    string `json:"key" binding:"required,max=64"`
	Value  string `json:"value" binding:"max=8192"`
	Keep   bool   `json:"keep"`
	Secret *bool  `json:"secret,omitempty"`
}

// ResourcesRequest limits a dynamic app's container.
type ResourcesRequest struct {
	MemoryMiB   int  `json:"memoryMiB" binding:"omitempty,min=64,max=4096"`
	CPUMilli    int  `json:"cpuMilli" binding:"omitempty,min=100,max=4000"`
	IdleMinutes *int `json:"idleMinutes" binding:"omitempty,min=0,max=1440"`
}

// ConfigRequest is the full configuration a deployment uses.
type ConfigRequest struct {
	Scopes    []string          `json:"scopes" binding:"max=100,dive,required,max=128"`
	Uses      []domain.UseGrant `json:"uses" binding:"max=100,dive"`
	Env       []EnvValueRequest `json:"env" binding:"max=200,dive"`
	Egress    []string          `json:"egress" binding:"max=50"`
	Resources ResourcesRequest  `json:"resources"`
}

// PermissionRequest applies only reviewed permission changes to the observed live deployment.
type PermissionRequest struct {
	DeploymentID int64    `json:"deploymentId,string" binding:"required,gt=0"`
	BaseID       int64    `json:"baseId,string" binding:"required,gt=0"`
	Scopes       []string `json:"scopes" binding:"required,max=100,dive,required,max=128"`
}

// SaveConfigRequest binds the editor to its release and last observed configuration.
type SaveConfigRequest struct {
	BaseID    int64         `json:"baseId,string" binding:"min=0"`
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
	Installation int64  `form:"installation" binding:"required,gt=0"`
	App          string `form:"app" binding:"required,max=32"`
	Return       string `form:"return" binding:"max=2000"`
}

// SetEnabledRequest distinguishes an explicit false from an omitted flag.
type SetEnabledRequest struct {
	Enabled *bool `json:"enabled" binding:"required"`
}

// PrepareSystemRequest optionally names a manually imported system bundle.
type PrepareSystemRequest struct {
	ReleaseVersion string `json:"releaseVersion,omitempty"`
}

// InstallRequest pins the selected catalog archive across refreshes.
type InstallRequest struct {
	Digest string `json:"digest" binding:"required,len=64,hexadecimal"`
}

// PublishRequest selects a saved configuration or a previously live deployment.
type PublishRequest struct {
	// Upgrade is set only by the internal build workflow, never by a public request.
	Upgrade    *UpgradeRequest `json:"-"`
	ConfigID   int64           `json:"configId,string" binding:"required_without=RollbackOf,excluded_with=RollbackOf,min=0"`
	RollbackOf int64           `json:"rollbackOf,string" binding:"min=0"`
}

// UpgradeRequest identifies the exact deployment and configuration reviewed at build time.
type UpgradeRequest struct {
	Progress                          func(string) `json:"-"`
	Reviewed                          *BuildConfigRequest
	Version                           int
	ReleaseID, DeploymentID, ConfigID int64
}

// Project is the persisted, non-secret source and build configuration.
type Project struct {
	WorkspaceID int64                `json:"workspaceId,string" binding:"required,gt=0"`
	Root        string               `json:"root" binding:"required,max=256"`
	Output      string               `json:"output" binding:"required,max=256"`
	Command     string               `json:"command" binding:"max=8192"`
	Environment protocol.Environment `json:"environment"`
}

// ProjectRequest replaces a project's build settings at the displayed app version.
type ProjectRequest struct {
	Version int      `json:"version" binding:"required,gt=0"`
	Project *Project `json:"project" binding:"required"`
}

// SourcePreviewRequest checks the source at the reviewed app revision without creating a release.
type SourcePreviewRequest struct {
	Version int `json:"version" binding:"required,gt=0"`
}

// BuildRequest names the artifact separately from the reviewed workspace settings.
type BuildRequest struct {
	ReleaseVersion string `json:"releaseVersion,omitempty"`
	Version        int    `json:"version" binding:"required,gt=0"`
}

// SourceRequest updates non-secret build settings at the reviewed application version.
type SourceRequest struct {
	Version int                     `json:"version" binding:"required,gt=0"`
	Source  *domain.ContainerSource `json:"source" binding:"required"`
}

// BuildConfigRequest carries the runtime settings confirmed before a source build.
type BuildConfigRequest struct {
	BaseID int64         `json:"baseId,string" binding:"min=0"`
	Config ConfigRequest `json:"config"`
}

// ContainerBuildRequest pins a checked revision or resolves the current source on explicit request.
type ContainerBuildRequest struct {
	ReleaseVersion string              `json:"releaseVersion,omitempty"`
	Reviewed       *BuildConfigRequest `json:"reviewed,omitempty" binding:"omitempty"`
	Version        int                 `json:"version" binding:"required,gt=0"`
	Revision       string              `json:"revision" binding:"max=71"`
	Publish        bool                `json:"publish"`
}
