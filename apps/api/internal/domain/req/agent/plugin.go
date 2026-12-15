package agent

// PluginIDRequest addresses a source, install or connection by ID.
type PluginIDRequest struct {
	ID int64 `uri:"id" binding:"required,gt=0"`
}

// PluginSourceRequest adds a marketplace source. Format is required when a repository holds several indexes.
type PluginSourceRequest struct {
	URL    string `json:"url" binding:"required,max=500"`
	Format string `json:"format" binding:"omitempty,oneof=omw claude codex"`
}

// PluginGitHubRequest adds a GitHub repository or subdirectory; its content decides between source and package.
type PluginGitHubRequest struct {
	URL string `json:"url" binding:"required,max=500"`
	Ref string `json:"ref,omitempty" binding:"omitempty,max=200"`
}

// PluginCatalogRequest filters the merged catalog.
type PluginCatalogRequest struct {
	Query    string `form:"q" binding:"max=200"`
	Type     string `form:"type" binding:"omitempty,oneof=skill mcp"`
	SourceID int64  `form:"sourceId,string" binding:"omitempty,gt=0"`
}

// PluginMCPRequest describes a manually added MCP server.
type PluginMCPRequest struct {
	Name string `json:"name" binding:"required,max=64"`
	URL  string `json:"url" binding:"required,max=2000"`
	Auth string `json:"auth" binding:"required,oneof=none bearer"`
}

// PluginPreviewRequest names exactly one origin: a catalog entry, a GitHub location, a manual MCP server,
// a pasted MCP config or an existing install to update.
type PluginPreviewRequest struct {
	SourceID  int64             `json:"sourceId,string,omitempty" binding:"omitempty,gt=0"`
	Entry     string            `json:"entry,omitempty" binding:"required_with=SourceID,max=64"`
	URL       string            `json:"url,omitempty" binding:"omitempty,max=500"`
	Ref       string            `json:"ref,omitempty" binding:"omitempty,max=200"`
	Format    string            `json:"format,omitempty" binding:"omitempty,oneof=claude codex generic skill"`
	MCP       *PluginMCPRequest `json:"mcp,omitempty"`
	MCPConfig string            `json:"mcpConfig,omitempty" binding:"omitempty,max=65536"`
	InstallID int64             `json:"installId,string,omitempty" binding:"omitempty,gt=0"`
}

// PluginInstallRequest confirms a preview with the selected component keys.
type PluginInstallRequest struct {
	PreviewID  string   `json:"previewId" binding:"required,max=64"`
	Components []string `json:"components" binding:"max=200,dive,max=140"`
}

// PluginVersionRequest carries the install or connection version for optimistic concurrency.
type PluginVersionRequest struct {
	Version int `json:"version" binding:"required,gt=0"`
}

// PluginConfigureRequest toggles an install and its components.
type PluginConfigureRequest struct {
	Version    int             `json:"version" binding:"required,gt=0"`
	Enabled    *bool           `json:"enabled,omitempty"`
	Components map[string]bool `json:"components,omitempty" binding:"max=200"`
}

// PluginForkRequest copies a packaged skill into an editable local skill.
type PluginForkRequest struct {
	Skill string `json:"skill" binding:"required,max=64"`
	Name  string `json:"name" binding:"required,max=64"`
}

// PluginSkillNameRequest names a local skill directory.
type PluginSkillNameRequest struct {
	Name string `json:"name" binding:"required,max=64"`
}

// PluginSkillReadRequest reads a skill's instructions for the detail view.
type PluginSkillReadRequest struct {
	Name string `form:"name" binding:"required,max=64"`
}

// PluginCredentialRequest keeps, sets or clears a connection secret. Value is write-only.
type PluginCredentialRequest struct {
	Action string `json:"action" binding:"required,oneof=keep set clear"`
	Value  string `json:"value" binding:"required_if=Action set,max=8192"`
}

// PluginConnectionRequest configures a connection. URL changes are allowed only for manual connections.
type PluginConnectionRequest struct {
	Version    int                     `json:"version" binding:"required,gt=0"`
	URL        string                  `json:"url,omitempty" binding:"omitempty,max=2000"`
	Credential PluginCredentialRequest `json:"credential"`
}

// PluginGrantRequest sets the grant of each discovered tool against its current fingerprint.
type PluginGrantRequest struct {
	Version int               `json:"version" binding:"required,gt=0"`
	Tools   map[string]string `json:"tools" binding:"max=500,dive,oneof='' read sensitive"`
}
