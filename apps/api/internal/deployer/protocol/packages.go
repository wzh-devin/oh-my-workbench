package protocol

import (
	"path"
	"regexp"
	"strings"
	"time"
)

type PackageAction string
type PackageManager string
type PackageScope string
type PackageSource string

const (
	Packages        Operation      = "packages"
	PurgePackages   Operation      = "purge_packages"
	PackageVersions PackageAction  = "versions"
	PackageActivate PackageAction  = "activate"
	PackageSnapshot PackageAction  = "snapshot"
	PackageScan     PackageAction  = "scan"
	PackageInstall  PackageAction  = "install"
	PackageRemove   PackageAction  = "remove"
	PackagePolicy   PackageAction  = "policy"
	PackageReuse    PackageAction  = "reuse"
	APT             PackageManager = "apt"
	APK             PackageManager = "apk"
	Mise            PackageManager = "mise"
	Pip             PackageManager = "pip"
	NPM             PackageManager = "npm"
	ImageScope      PackageScope   = "image"
	SharedScope     PackageScope   = "shared"
	WorkspaceScope  PackageScope   = "workspace"
	ProjectScope    PackageScope   = "project"
	SourceUser      PackageSource  = "user"
	SourceAgent     PackageSource  = "agent"
	SourceImage     PackageSource  = "image"
	SourceExternal  PackageSource  = "external"
)

type Package struct {
	Manager PackageManager `json:"manager"`
	Name    string         `json:"name"`
	Version string         `json:"version"`
	Scope   PackageScope   `json:"scope"`
}
type PackageRequest struct {
	Package
	Action  PackageAction `json:"action"`
	Project string        `json:"project,omitempty"`
	Confirm *bool         `json:"confirm,omitempty"`
}
type PackageSpec struct {
	Request     PackageRequest `json:"request"`
	Environment Environment    `json:"environment"`
}
type InstalledPackage struct {
	Package
	Source PackageSource `json:"source"`
	Active bool          `json:"active,omitempty"`
	Bin    string        `json:"bin,omitempty"`
}
type PackageEvent struct {
	InstalledPackage
	Action  PackageAction `json:"action"`
	Project string        `json:"project,omitempty"`
	Session string        `json:"session,omitempty"`
	At      time.Time     `json:"at"`
	Error   string        `json:"error,omitempty"`
}
type PackageInventory struct {
	Versions      []string           `json:"versions,omitempty"`
	Items         []InstalledPackage `json:"items"`
	Events        []PackageEvent     `json:"events,omitempty"`
	Confirm       bool               `json:"confirm"`
	Scanned       *time.Time         `json:"scanned,omitempty"`
	Error         string             `json:"error,omitempty"`
	NeedsApproval bool               `json:"needsApproval,omitempty"`
	Outcome       PackageAction      `json:"outcome,omitempty"`
}

var debianName = regexp.MustCompile(`^[a-z0-9][a-z0-9+.-]{1,99}$`)
var debianVersion = regexp.MustCompile(`^([0-9]+:)?[0-9][a-zA-Z0-9.+~-]{0,95}$`)
var packageName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$`)
var scopedNPM = regexp.MustCompile(`^@[a-z0-9][a-z0-9._-]{0,49}/[a-z0-9][a-z0-9._-]{0,99}$`)
var pep503Separator = regexp.MustCompile(`[-_.]+`)
var npmRelease = regexp.MustCompile(`^[0-9]+[.][0-9]+[.][0-9]+([-+][a-zA-Z0-9._+-]+)?$`)
var packageVersion = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,95}$`)

// validName rejects URLs, shell fragments and package manager switches at the registry boundary.
func (p Package) validName() bool {
	if p.Manager == APT {
		return debianName.MatchString(p.Name)
	}
	return (p.Manager == Mise || p.Manager == NPM || p.Manager == Pip) && (packageName.MatchString(p.Name) || p.Manager == NPM && scopedNPM.MatchString(p.Name))
}

// Valid checks registry coordinates, including read-only Alpine image observations.
func (p Package) Valid() bool {
	if p.Manager == APK {
		return p.Scope == ImageScope && packageName.MatchString(p.Name) && p.Manager.ValidVersion(p.Version)
	}
	return p.validName() && p.Manager.ValidVersion(p.Version)
}

// MatchesName compares normalized PyPI distribution names without conflating case-sensitive tool paths.
func (p Package) MatchesName(request string) bool {
	if p.Manager == Pip {
		return strings.EqualFold(pep503Separator.ReplaceAllString(p.Name, "-"), pep503Separator.ReplaceAllString(request, "-"))
	}
	return p.Name == request
}

// ValidVersion checks the shape of untrusted release identifiers returned by a registry.
func (m PackageManager) ValidVersion(v string) bool {
	if m == APT {
		return len(v) <= 96 && debianVersion.MatchString(v)
	}
	return packageVersion.MatchString(v) && strings.ContainsAny(v, "0123456789")
}

// Valid limits project operations to a canonical workspace subdirectory and keeps shared writes user-only.
func (r PackageRequest) Valid(agent bool) bool {
	if len(r.Project) > 512 || strings.ContainsAny(r.Project, "\x00\r\n") || r.Project != "" && (path.Clean(r.Project) != r.Project || path.IsAbs(r.Project) || r.Project == "." || r.Project == ".." || strings.HasPrefix(r.Project, "../")) {
		return false
	}
	if (r.Confirm != nil) != (r.Action == PackagePolicy) {
		return false
	}
	switch r.Action {
	case PackageVersions:
		return r.validName() && r.Version == "" && r.Scope == ""
	case PackageScan:
		return r.Package == (Package{})
	case PackagePolicy, PackageSnapshot:
		return !agent && r.Package == (Package{})
	case PackageActivate:
		if agent || !r.Package.Valid() {
			return false
		}
		return r.Manager == Mise && (r.Scope == WorkspaceScope || r.Scope == SharedScope) ||
			r.Manager == APT && r.Scope == WorkspaceScope
	case PackageRemove, PackageInstall:
		if !r.Package.Valid() || agent && r.Action == PackageRemove {
			return false
		}
		if r.Manager == APT {
			return r.Scope == WorkspaceScope
		}
		if r.Manager == Mise {
			return r.Scope == WorkspaceScope || !agent && r.Scope == SharedScope
		}
		return r.Scope == ProjectScope && (r.Manager != NPM || r.Action == PackageRemove || npmRelease.MatchString(r.Version))
	}
	return false
}
