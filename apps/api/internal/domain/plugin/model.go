package plugin

// Diagnostic explains one finding with the file it came from.
type Diagnostic struct {
	Level   string `json:"level"`
	Path    string `json:"path,omitempty"`
	Message string `json:"message"`
}

// Skill is a normalized skill. Dir is relative to the package root; Resources are relative to Dir.
type Skill struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Dir         string   `json:"dir"`
	Invocation  string   `json:"invocation"`
	RequiresMCP []string `json:"requiresMcp,omitempty"`
	Resources   []string `json:"resources,omitempty"`
	Status      string   `json:"status"`
	Reason      string   `json:"reason,omitempty"`
}

// Server is a normalized MCP server declaration. It never carries a secret value.
type Server struct {
	Name      string `json:"name"`
	Transport string `json:"transport"`
	URL       string `json:"url,omitempty"`
	Auth      string `json:"auth"`
	Status    string `json:"status"`
	Reason    string `json:"reason,omitempty"`
}

// Package is the format-independent result of parsing one package snapshot.
type Package struct {
	Format      string       `json:"format"`
	Name        string       `json:"name"`
	Version     string       `json:"version,omitempty"`
	Title       string       `json:"title"`
	Description string       `json:"description,omitempty"`
	Skills      []Skill      `json:"skills"`
	Servers     []Server     `json:"servers"`
	Diagnostics []Diagnostic `json:"diagnostics"`
}

// Origin pins where a release came from. Commit and Path locate it; the release digest identifies it.
type Origin struct {
	Format string `json:"format"`
	Repo   string `json:"repo,omitempty"`
	Ref    string `json:"ref,omitempty"`
	Commit string `json:"commit,omitempty"`
	Path   string `json:"path,omitempty"`
	Upload string `json:"upload,omitempty"`
}

// Release is one immutable installed version. Root is its home-relative directory.
type Release struct {
	Version string  `json:"version"`
	Digest  string  `json:"digest"`
	Root    string  `json:"root"`
	Origin  Origin  `json:"origin"`
	Package Package `json:"package"`
	// Parser is the format.ParserRevision that produced Package; zero means a release from before revisions.
	Parser int `json:"parser,omitempty"`
}

// ComponentState is the user's choice for one component, keyed by "<kind>/<name>".
type ComponentState struct {
	Enabled bool `json:"enabled"`
}

// CatalogEntry is one marketplace listing. Components is empty when the index does not declare them.
type CatalogEntry struct {
	Name        string   `json:"name"`
	Title       string   `json:"title"`
	Description string   `json:"description,omitempty"`
	Version     string   `json:"version,omitempty"`
	Components  []string `json:"components,omitempty"`
	Repo        string   `json:"repo"`
	Commit      string   `json:"commit,omitempty"`
	Ref         string   `json:"ref,omitempty"`
	Path        string   `json:"path,omitempty"`
	SHA256      string   `json:"sha256,omitempty"`
	Category    string   `json:"category,omitempty"`
	Status      string   `json:"status"`
	Reason      string   `json:"reason,omitempty"`
}

// Tool is one discovered MCP tool with the user's grant. A changed fingerprint voids the grant.
type Tool struct {
	Name               string `json:"name"`
	Slug               string `json:"slug"`
	Title              string `json:"title,omitempty"`
	Description        string `json:"description,omitempty"`
	InputSchema        string `json:"inputSchema"`
	ReadOnlyHint       bool   `json:"readOnlyHint,omitempty"`
	Fingerprint        string `json:"fingerprint"`
	Grant              string `json:"grant"`
	GrantedFingerprint string `json:"grantedFingerprint,omitempty"`
}

// Key returns the component key used in install state and selections.
func Key(kind, name string) string { return kind + "/" + name }
