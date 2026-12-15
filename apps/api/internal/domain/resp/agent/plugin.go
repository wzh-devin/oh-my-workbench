package agent

import (
	"time"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
)

// PluginSourceResponse is a marketplace source and its last sync result.
type PluginSourceResponse struct {
	ID        int64      `json:"id,string"`
	Format    string     `json:"format"`
	Repo      string     `json:"repo"`
	Ref       string     `json:"ref"`
	Commit    string     `json:"commit"`
	Title     string     `json:"title"`
	Entries   int        `json:"entries"`
	SyncedAt  *time.Time `json:"syncedAt"`
	LastError string     `json:"lastError"`
	Version   int        `json:"version"`
}

// PluginCatalogItemResponse is one catalog entry with its install state.
type PluginCatalogItemResponse struct {
	plugin_domain.CatalogEntry
	SourceID    int64  `json:"sourceId,string"`
	SourceTitle string `json:"sourceTitle"`
	InstallID   *int64 `json:"installId,string,omitempty"`
}

// PluginCatalogResponse lists entries with per-type counts over the whole filtered result.
type PluginCatalogResponse struct {
	Items   []PluginCatalogItemResponse `json:"items"`
	Skills  int                         `json:"skills"`
	MCP     int                         `json:"mcp"`
	Pending int                         `json:"pending"`
}

// PluginPreviewComponentResponse is one selectable component of a preview.
type PluginPreviewComponentResponse struct {
	Key         string   `json:"key"`
	Kind        string   `json:"kind"`
	Name        string   `json:"name"`
	Description string   `json:"description,omitempty"`
	Status      string   `json:"status"`
	Reason      string   `json:"reason,omitempty"`
	Host        string   `json:"host,omitempty"`
	Auth        string   `json:"auth,omitempty"`
	RequiresMCP []string `json:"requiresMcp,omitempty"`
	Selected    bool     `json:"selected"`
	Change      string   `json:"change,omitempty"`
}

// PluginPreviewResponse is a short-lived, server-held install plan.
// PluginGitHubResponse carries exactly one result: the market source added, or the package preview to confirm.
type PluginGitHubResponse struct {
	Source  *PluginSourceResponse  `json:"source,omitempty"`
	Preview *PluginPreviewResponse `json:"preview,omitempty"`
}

type PluginPreviewResponse struct {
	PreviewID      string                           `json:"previewId"`
	ExpiresAt      time.Time                        `json:"expiresAt"`
	Kind           string                           `json:"kind"`
	Name           string                           `json:"name"`
	Title          string                           `json:"title"`
	Description    string                           `json:"description,omitempty"`
	Version        string                           `json:"version"`
	Digest         string                           `json:"digest,omitempty"`
	Origin         plugin_domain.Origin             `json:"origin"`
	Files          int                              `json:"files"`
	Components     []PluginPreviewComponentResponse `json:"components"`
	Diagnostics    []plugin_domain.Diagnostic       `json:"diagnostics"`
	InstallID      *int64                           `json:"installId,string,omitempty"`
	CurrentVersion string                           `json:"currentVersion,omitempty"`
	ContentChanged bool                             `json:"contentChanged"`
	Installable    bool                             `json:"installable"`
}

// PluginToolResponse is one discovered MCP tool and its grant.
type PluginToolResponse struct {
	Name         string `json:"name"`
	Title        string `json:"title,omitempty"`
	Description  string `json:"description,omitempty"`
	ReadOnlyHint bool   `json:"readOnlyHint"`
	Grant        string `json:"grant"`
	Changed      bool   `json:"changed"`
}

// PluginConnectionResponse is a connection without its secret.
type PluginConnectionResponse struct {
	ID            int64                `json:"id,string"`
	Version       int                  `json:"version"`
	URL           string               `json:"url"`
	Auth          string               `json:"auth"`
	HasCredential bool                 `json:"hasCredential"`
	Status        string               `json:"status"`
	LastError     string               `json:"lastError,omitempty"`
	CheckedAt     *time.Time           `json:"checkedAt"`
	Tools         []PluginToolResponse `json:"tools"`
}

// PluginSkillResponse is an installed skill and whether chat can use it now.
type PluginSkillResponse struct {
	Key         string `json:"key"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Status      string `json:"status"`
	Reason      string `json:"reason,omitempty"`
	Enabled     bool   `json:"enabled"`
	Available   bool   `json:"available"`
	Resources   int    `json:"resources"`
	Dir         string `json:"dir"`
}

// PluginServerResponse is an installed MCP server with its connection.
type PluginServerResponse struct {
	Key        string                    `json:"key"`
	Name       string                    `json:"name"`
	URL        string                    `json:"url,omitempty"`
	Auth       string                    `json:"auth"`
	Status     string                    `json:"status"`
	Reason     string                    `json:"reason,omitempty"`
	Enabled    bool                      `json:"enabled"`
	Available  bool                      `json:"available"`
	Connection *PluginConnectionResponse `json:"connection,omitempty"`
}

// PluginInstallResponse is an installed package, local skill or manual connection.
type PluginInstallResponse struct {
	ID              int64                      `json:"id,string"`
	Kind            string                     `json:"kind"`
	Entry           string                     `json:"entry"`
	Title           string                     `json:"title"`
	Description     string                     `json:"description,omitempty"`
	SourceID        *int64                     `json:"sourceId,string,omitempty"`
	Enabled         bool                       `json:"enabled"`
	Version         int                        `json:"version"`
	Release         string                     `json:"release"`
	Digest          string                     `json:"digest"`
	Path            string                     `json:"path"`
	Origin          plugin_domain.Origin       `json:"origin"`
	PreviousRelease string                     `json:"previousRelease,omitempty"`
	Availability    string                     `json:"availability"`
	Skills          []PluginSkillResponse      `json:"skills"`
	Servers         []PluginServerResponse     `json:"servers"`
	Diagnostics     []plugin_domain.Diagnostic `json:"diagnostics"`
	UpdatedAt       time.Time                  `json:"updatedAt"`
}

// PluginLocalSkillResponse is a skills/ directory and its install, if any.
type PluginLocalSkillResponse struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	InstallID *int64 `json:"installId,string,omitempty"`
}

// PluginReloadResponse reports whether a local skill changed and became the active revision.
type PluginReloadResponse struct {
	Changed bool                  `json:"changed"`
	Install PluginInstallResponse `json:"install"`
}

// PluginSkillContentResponse is a skill's instructions for the detail view.
type PluginSkillContentResponse struct {
	Name      string   `json:"name"`
	Body      string   `json:"body"`
	Resources []string `json:"resources"`
}

// ChatExtensionResponse is a toolset the composer can reference.
type ChatExtensionResponse struct {
	ID          string                        `json:"id"`
	Kind        string                        `json:"kind"`
	Name        string                        `json:"name"`
	Title       string                        `json:"title"`
	Description string                        `json:"description"`
	Source      string                        `json:"source"`
	Actions     []ChatExtensionActionResponse `json:"actions"`
}

// ChatExtensionActionResponse names one callable action so stored tool calls can show a readable title.
type ChatExtensionActionResponse struct {
	AppMode string `json:"appMode"`
	Title   string `json:"title"`
}
