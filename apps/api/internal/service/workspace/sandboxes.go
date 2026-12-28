package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/platform/buildsandbox"
	"github.com/devin/oh-my-workbench/api/internal/platform/sandbox"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

var (
	ErrSandboxConflict = errors.New("环境或实例已发生变化，请刷新后重试")
	ErrProfileInvalid  = errors.New("请检查环境名称和版本")
)

// SandboxWorkspace describes preferences and the currently leased generation without exposing its credentials.
type SandboxWorkspace struct {
	ID          string               `json:"id"`
	Name        string               `json:"name"`
	Environment protocol.Environment `json:"environment"`
	Active      string               `json:"active,omitempty"`
}

type SandboxCatalog struct {
	Enabled  bool                        `json:"enabled"`
	Profiles []repository.SandboxProfile `json:"profiles"`
	sandbox.ImageCatalog
	Workspaces []SandboxWorkspace `json:"workspaces"`
}

// SandboxCatalog keeps stored profiles visible even when execution is disabled on the node.
func (s *Service) SandboxCatalog(ctx context.Context) (SandboxCatalog, error) {
	out := SandboxCatalog{Enabled: s.sandbox != nil, Workspaces: []SandboxWorkspace{}, ImageCatalog: sandbox.ImageCatalog{Images: []string{}, Managed: []protocol.ImageGrant{}}}
	profiles, err := s.store.SandboxProfile.List(ctx, false)
	if err != nil {
		return out, err
	}
	out.Profiles = profiles
	items, err := s.store.AgentWorkspace.List(ctx)
	if err != nil {
		return out, err
	}
	for _, item := range items {
		env, err := sandbox.WorkspaceEnvironment(item.Config)
		if err != nil {
			return out, err
		}
		row := SandboxWorkspace{ID: strconv.FormatInt(item.ID, 10), Name: item.Name, Environment: env}
		if s.sandbox != nil {
			if ep, ok := s.sandbox.Active(row.ID); ok {
				row.Active = ep.ContainerID
			}
		}
		out.Workspaces = append(out.Workspaces, row)
	}
	if !out.Enabled {
		return out, nil
	}
	out.ImageCatalog, err = s.sandbox.Images(ctx)
	return out, err
}

// RunningSandboxes obtains actual limits from the worker rather than showing pending settings.
func (s *Service) RunningSandboxes(ctx context.Context) ([]protocol.RunningInstance, error) {
	if s.sandbox == nil {
		return nil, ErrExecutorDisabled
	}
	result, err := protocol.NewClient[protocol.ImageGrant](s.socket, protocol.Workspace).Do(ctx, protocol.Command[protocol.ImageGrant]{Operation: protocol.Inventory})
	if err != nil {
		return nil, err
	}
	return append([]protocol.RunningInstance{}, result.RunningInstances...), nil
}

// ImagePackages reads the node's inventory for the approved image without touching a workspace.
func (s *Service) ImagePackages(ctx context.Context, name string) (*protocol.PackageInventory, error) {
	if s.sandbox == nil {
		return nil, ErrExecutorDisabled
	}
	result, err := protocol.NewClient[protocol.ImageGrant](s.socket, protocol.Workspace).Do(ctx, protocol.Command[protocol.ImageGrant]{
		Operation: protocol.ImagePackages, Spec: &protocol.ImageGrant{Name: name},
	})
	if err != nil {
		return nil, err
	}
	if result.Packages == nil {
		return nil, errors.New("missing image inventory")
	}
	return result.Packages, nil
}

// ChangeImage modifies node registrations only. The worker validates and pins each image.
func (s *Service) ChangeImage(ctx context.Context, op protocol.Operation, grant protocol.ImageGrant) error {
	if s.sandbox == nil {
		return ErrExecutorDisabled
	}
	_, err := protocol.NewClient[protocol.ImageGrant](s.socket, protocol.Workspace).Do(ctx, protocol.Command[protocol.ImageGrant]{Operation: op, Spec: &grant})
	return err
}

// SaveProfile validates the selected toolchain even when restoring a local draft from an older node.
func (s *Service) SaveProfile(ctx context.Context, id int64, version int, name string, env protocol.Environment) error {
	name = strings.TrimSpace(name)
	if name == "" || (id == 0) != (version == 0) {
		return ErrProfileInvalid
	}
	if s.sandbox == nil {
		return ErrExecutorDisabled
	}
	if err := env.Validate(); err != nil {
		return err
	}
	catalog, err := s.sandbox.Images(ctx)
	if err != nil {
		return err
	}
	if env.Image != "" && !slices.Contains(catalog.Images, env.Image) {
		return protocol.ErrEnvironment
	}
	raw, err := json.Marshal(env.WithDefaults())
	if err != nil {
		return err
	}
	if id == 0 {
		id = idgen.Next()
	}
	ok, err := s.store.SandboxProfile.Save(ctx, repository.SandboxProfile{ID: id, Version: version + 1, Name: name, Environment: raw, Enabled: true, UpdatedAt: time.Now()})
	if err != nil {
		return err
	}
	if !ok {
		return ErrSandboxConflict
	}
	return nil
}

// ManageProfile guards both deactivation and deletion against stale browser tabs.
func (s *Service) ManageProfile(ctx context.Context, id int64, version int, enabled *bool) error {
	var ok bool
	var err error
	if enabled == nil {
		ok, err = s.store.SandboxProfile.Delete(ctx, id, version)
	} else {
		ok, err = s.store.SandboxProfile.SetEnabled(ctx, id, version, *enabled)
	}
	if err != nil {
		return err
	}
	if !ok {
		return ErrSandboxConflict
	}
	return nil
}

// StartSandbox resolves the saved workspace and starts or reuses only the selected environment.
func (s *Service) StartSandbox(ctx context.Context, id int64) error {
	if s.sandbox == nil {
		return ErrExecutorDisabled
	}
	ws, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return err
	}
	if ws.ArchivedAt != nil || ws.Status != StatusReady {
		return ErrWorkspaceNotFound
	}
	env, err := sandbox.WorkspaceEnvironment(ws.Config)
	if err != nil {
		return err
	}
	_, err = s.sandbox.Acquire(ctx, sandbox.AcquireOptions{WorkspaceID: strconv.FormatInt(id, 10), RootKey: ws.RootKey, Environment: env})
	return err
}

// StopSandbox requires the full generation shown at confirmation to protect replacement instances.
func (s *Service) StopSandbox(ctx context.Context, id int64, instance string) error {
	if s.sandbox == nil {
		return ErrExecutorDisabled
	}
	if instance == "" {
		return ErrSandboxConflict
	}
	return s.sandbox.ReleaseInstance(ctx, strconv.FormatInt(id, 10), instance)
}

// ProbeSandbox uses a fresh, empty build filesystem with no workspace mounts or application secrets.
func (s *Service) ProbeSandbox(ctx context.Context, env protocol.Environment) (string, error) {
	if s.sandbox == nil {
		return "", ErrExecutorDisabled
	}
	if err := env.Validate(); err != nil {
		return "", err
	}
	const probe = `set -e
printf '工作目录  %s\n' "$PWD"
id
test -w /workspace
echo '工作目录可写'
for tool in node npm pnpm yarn bun deno python3 go java rustc git; do
  if command -v "$tool" >/dev/null; then
    printf '%s  ' "$tool"
    "$tool" --version 2>&1 | head -n 1
  fi
done`
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	var log strings.Builder
	task := buildsandbox.Task{Socket: s.socket, Command: probe, Environment: env, Source: bytes.NewReader(make([]byte, 1024)), Log: func(_ string, data string) error {
		if log.Len()+len(data) > 16384 {
			return fmt.Errorf("probe output too large")
		}
		_, err := log.WriteString(data)
		return err
	}}
	err := task.Run(ctx)
	return log.String(), err
}

// Packages targets the running generation, or the saved environment when preparing a stopped workspace.
func (s *Service) Packages(ctx context.Context, id int64, request protocol.PackageRequest) (*protocol.PackageInventory, error) {
	if s.sandbox == nil {
		return nil, ErrExecutorDisabled
	}
	ws, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	if ws.ArchivedAt != nil || ws.Status != StatusReady {
		return nil, ErrWorkspaceNotFound
	}
	ref := protocol.Ref{WorkspaceID: strconv.FormatInt(id, 10), RootKey: ws.RootKey, Launch: "packages"}
	spec := protocol.PackageSpec{Request: request}
	if active, ok := s.sandbox.Active(ref.WorkspaceID); ok {
		ref = active.Ref
		if request.Action != protocol.PackageSnapshot {
			s.sandbox.Touch(ref.WorkspaceID)
		}
	} else {
		spec.Environment, err = sandbox.WorkspaceEnvironment(ws.Config)
		if err != nil {
			return nil, err
		}
	}
	result, err := protocol.NewClient[protocol.PackageSpec](s.socket, protocol.Workspace).Do(ctx, protocol.Command[protocol.PackageSpec]{Operation: protocol.Packages, Ref: ref, Spec: &spec})
	if err != nil {
		return nil, err
	}
	if result.Packages == nil {
		return nil, errors.New("missing package inventory")
	}
	return result.Packages, nil
}
