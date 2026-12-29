package subapp

import (
	"fmt"
	"net/url"
	"path"
	"regexp"
	"strings"

	"github.com/google/go-containerregistry/pkg/name"
)

// ContainerSource identifies a reviewed source. Credentials belong to the build node.
type ContainerSource struct {
	WorkspaceID int64  `json:"workspaceId,string,omitempty"`
	Kind        string `json:"kind"`
	Repository  string `json:"repository,omitempty"`
	Branch      string `json:"branch,omitempty"`
	Root        string `json:"root,omitempty"`
	Image       string `json:"image,omitempty"`
	Port        int    `json:"port,omitempty"`
	Health      string `json:"health,omitempty"`
}

var (
	gitPath        = regexp.MustCompile("^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)+$")
	gitBranch      = regexp.MustCompile("^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,199}$")
	sourceRevision = regexp.MustCompile("^(?:[0-9a-f]{40}|[0-9a-f]{64}|sha256:[0-9a-f]{64})$")
)

// Validate checks external node sources. Workspace sources never enter the node as JSON.
func (s ContainerSource) Validate() error {
	if s.WorkspaceID != 0 {
		return ErrInvalid
	}
	if s.Kind == SourceImage {
		if _, err := name.ParseReference(s.Image, name.StrictValidation); err != nil || s.Port < 1 || s.Port > 65535 || !strings.HasPrefix(s.Health, "/") || strings.ContainsAny(s.Health, "?# \r\n") || len(s.Health) > 256 || s.Root != "" || s.Branch != "" || s.Repository != "" {
			return fmt.Errorf("%w：请填写完整镜像地址（含标签或摘要）、服务端口和健康检查路径", ErrInvalid)
		}
		return nil
	}
	if s.Image != "" || s.Port != 0 || s.Health != "" || strings.ContainsAny(s.Root, "\\\x00\n\r") {
		return fmt.Errorf("%w：源码目录或来源设置无效", ErrInvalid)
	}
	if s.Kind == SourceLocal {
		if s.Repository != "" || s.Branch != "" || !path.IsAbs(s.Root) || s.Root == "/" || len(s.Root) > 4096 || path.Clean(s.Root) != s.Root {
			return fmt.Errorf("%w：请填写构建节点上包含 omw.json 的源码目录绝对路径", ErrInvalid)
		}
		return nil
	}
	if s.Root == "" || len(s.Root) > 256 || path.IsAbs(s.Root) || path.Clean(s.Root) != s.Root || s.Root == ".." || strings.HasPrefix(s.Root, "../") {
		return fmt.Errorf("%w：构建目录应为仓库内相对路径，根目录填 .", ErrInvalid)
	}
	u, err := url.Parse(s.Repository)
	if s.Kind != SourceGit || err != nil || len(s.Repository) > 512 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.RawPath != "" || u.ForceQuery || path.Clean(u.Path) != u.Path || !gitPath.MatchString(strings.TrimPrefix(u.Path, "/")) || !gitBranch.MatchString(s.Branch) || strings.Contains(s.Branch, "..") || strings.Contains(s.Branch, "//") || strings.HasSuffix(s.Branch, "/") {
		return fmt.Errorf("%w：请填写不含凭据的 HTTPS 仓库地址和有效分支", ErrInvalid)
	}
	return nil
}

// NodeBuild carries the reviewed source to the private node. Only local sources specify a host directory.
type NodeBuild struct {
	Archive  []byte          `json:"-"` // Workspace tar travels as a raw request body, never persisted in provenance.
	Slug     string          `json:"slug"`
	Source   ContainerSource `json:"source"`
	Revision string          `json:"revision,omitempty"`
}

// ValidRevision limits pinned inputs to Git object IDs and immutable image or snapshot digests.
func (b NodeBuild) ValidRevision() bool {
	return sourceRevision.MatchString(b.Revision) && (b.Source.Kind == SourceGit) != strings.HasPrefix(b.Revision, "sha256:")
}

// NodeResult carries either a safe progress event or the final metadata and optional manifest ZIP.
type NodeResult struct {
	Progress string    `json:"progress,omitempty"`
	Manifest *Manifest `json:"manifest,omitempty"`
	Root     string    `json:"root,omitempty"`
	Revision string    `json:"revision"`
	Bundle   []byte    `json:"bundle,omitempty"`
	Error    string    `json:"error,omitempty"`
}
