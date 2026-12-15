// Package plugin holds the plugin marketplace domain: enums, the normalized package model and errors.
package plugin

import "regexp"

// Component kinds a package can provide.
const (
	ComponentSkill = "skill"
	ComponentMCP   = "mcp"
)

// Install kinds. A package comes from a source or an upload, a local skill lives in skills/, a connection is a manual MCP.
const (
	InstallPackage    = "package"
	InstallLocalSkill = "local_skill"
	InstallConnection = "connection"
)

// Source and package formats the importer understands.
const (
	FormatOMW     = "omw"
	FormatClaude  = "claude"
	FormatCodex   = "codex"
	FormatGeneric = "generic"
	FormatSkill   = "skill"
	FormatManual  = "manual"
)

// Component statuses computed from the package itself, before user configuration.
const (
	StatusReady       = "ready"
	StatusNeedsSetup  = "needs_setup"
	StatusUnsupported = "unsupported"
	StatusBlocked     = "blocked"
)

// Skill invocation policies after normalizing Claude, Codex and OMW flags.
const (
	InvocationManual  = "manual"
	InvocationSuggest = "suggest"
)

// MCP authentication kinds.
const (
	AuthNone   = "none"
	AuthBearer = "bearer"
	AuthOAuth2 = "oauth2"
)

// MCP transports. Only streamable HTTP is executable; the others are recognized to explain why not.
const (
	TransportHTTP  = "http"
	TransportSSE   = "sse"
	TransportStdio = "stdio"
)

// Connection health.
const (
	ConnectionUntested = "untested"
	ConnectionReady    = "ready"
	ConnectionFailed   = "failed"
)

// Tool grants. A grant maps onto the chat approval policy: read runs without approval, sensitive asks every time unless FULL.
const (
	GrantNone      = ""
	GrantRead      = "read"
	GrantSensitive = "sensitive"
)

// Diagnostic levels.
const (
	DiagnosticInfo    = "info"
	DiagnosticWarning = "warning"
	DiagnosticError   = "error"
)

// Extension ID prefixes in chat. An external ID is a prefix plus 16 hex digits.
const (
	ExtensionSkillPrefix = "sk"
	ExtensionMCPPrefix   = "mc"
)

// extensionID matches the whole external namespace. Built-in app registration rejects it, so the two never overlap.
var extensionID = regexp.MustCompile(`^(?:sk|mc)[0-9a-f]{16}$`)

// IsExtensionID reports whether an app ID names an installed skill or MCP connection rather than a built-in app.
func IsExtensionID(id string) bool { return extensionID.MatchString(id) }
