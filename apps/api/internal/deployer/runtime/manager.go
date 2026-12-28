// Package runtime owns one isolation boundary for application, workspace and build instances.
package runtime

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"hash/maphash"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/executor"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"golang.org/x/sync/singleflight"
)

// Manager serializes by resource owner. Only approved tool containers receive an executor.
type Manager struct {
	Engine            *docker.Client
	Root, ReleaseRoot string
	Tools             *Tools
	Executor          *executor.Pool
	imageLock         sync.Mutex
	imageScans        singleflight.Group
	packageLocks      [128]sync.Mutex
	sharedLock        sync.RWMutex
	locks             [128]sync.RWMutex
}

var lockSeed = maphash.MakeSeed()

// owner rejects mixed identities before a request can select a lock or a host path.
func (m *Manager) owner(kind protocol.Purpose, ref protocol.Ref) (string, error) {
	if ref.Container != "" && !docker.FullID.MatchString(ref.Container) || ref.Launch != "" && !identifier.MatchString(ref.Launch) {
		return "", errors.New("invalid instance identity")
	}
	if kind == protocol.Application {
		if ref.AppID <= 0 || ref.DeploymentID <= 0 || ref.ReleaseID <= 0 || ref.ConfigID <= 0 || !docker.FullID.MatchString(ref.Digest) || ref.WorkspaceID != "" || ref.RootKey != "" || ref.BuildID != "" {
			return "", errors.New("invalid application binding")
		}
		return "app/" + strconv.FormatInt(ref.AppID, 10), nil
	}
	if m.Tools == nil || ref.Binding != (protocol.Binding{}) || ref.Launch == "" {
		return "", errors.New("invalid execution binding")
	}
	if kind == protocol.Workspace && ref.BuildID == "" && identifier.MatchString(ref.WorkspaceID) && identifier.MatchString(ref.RootKey) {
		return "workspace/" + ref.WorkspaceID, nil
	}
	if kind == protocol.Build && ref.WorkspaceID == "" && ref.RootKey == "" && identifier.MatchString(ref.BuildID) {
		return "build/" + ref.BuildID, nil
	}
	return "", errors.New("invalid sandbox purpose or owner")
}

// execute serializes mutations per owner while allowing concurrent inspection and log reads.
func (m *Manager) execute(ctx context.Context, cmd protocol.Command[json.RawMessage]) (protocol.Instance, error) {
	ref, op := cmd.Ref, cmd.Operation
	out := protocol.Instance{Ref: ref}
	if op == protocol.RegisterImage || op == protocol.DescribeImage || op == protocol.RemoveImage || op == protocol.ImagePackages || op == protocol.Inventory {
		if cmd.Purpose != protocol.Workspace || ref != (protocol.Ref{}) || cmd.Previous != nil || cmd.Probe || m.Tools == nil || (op == protocol.Inventory) != (cmd.Spec == nil) {
			return out, protocol.ErrUnsupported
		}
		if op == protocol.Inventory {
			entries, err := m.inventory(ctx)
			out.RunningInstances = entries
			return out, err
		}
		var grant protocol.ImageGrant
		if err := protocol.Decode(bytes.NewReader(*cmd.Spec), &grant); err != nil {
			return out, err
		}
		if op == protocol.ImagePackages {
			if grant.Name == "" || grant.Digest != "" || grant.Description != "" {
				return out, protocol.ErrImage
			}
			var err error
			out.Packages, err = m.imagePackages(ctx, grant.Name)
			return out, err
		}
		return out, m.changeImage(ctx, op, grant)
	}
	if op == protocol.Packages {
		if cmd.Purpose != protocol.Workspace || cmd.Spec == nil || cmd.Previous != nil || cmd.Probe {
			return out, protocol.ErrUnsupported
		}
		if _, err := m.owner(cmd.Purpose, ref); err != nil {
			return out, err
		}
		var spec protocol.PackageSpec
		if err := protocol.Decode(bytes.NewReader(*cmd.Spec), &spec); err != nil || !spec.Request.Valid(false) {
			return out, protocol.ErrUnsupported
		}
		var err error
		out.Packages, err = m.packages(ctx, ref, spec, "", false, false)
		return out, err
	}
	if (op == protocol.Create || op == protocol.Update) != (cmd.Spec != nil) || (op == protocol.Update) != (cmd.Previous != nil) || cmd.Probe && op != protocol.Inspect {
		return out, errors.New("invalid operation parameters")
	}
	if op == protocol.List || op == protocol.Images {
		if ref != (protocol.Ref{}) || m.Tools == nil || (cmd.Purpose != protocol.Workspace && cmd.Purpose != protocol.Build) {
			return out, protocol.ErrUnsupported
		}
		if op == protocol.Images {
			images, managed, err := m.images()
			out.Images, out.Managed = images, managed
			return out, err
		}
		return m.list(ctx, cmd.Purpose)
	}
	key, err := m.owner(cmd.Purpose, ref)
	if err != nil {
		return out, err
	}
	lock := &m.locks[maphash.String(lockSeed, key)%uint64(len(m.locks))]
	if op == protocol.Inspect || op == protocol.Logs {
		lock.RLock()
		defer lock.RUnlock()
	} else {
		lock.Lock()
		defer lock.Unlock()
	}
	if err := ctx.Err(); err != nil {
		return out, err
	}
	switch op {
	case protocol.PurgePackages:
		if cmd.Purpose != protocol.Workspace || ref.Container != "" {
			return out, protocol.ErrUnsupported
		}
		return out, m.purgePackages(ctx, ref)
	case protocol.Create, protocol.Update:
		if cmd.Purpose == protocol.Application {
			if prev := cmd.Previous; prev != nil {
				previous, err := m.owner(cmd.Purpose, *prev)
				if err != nil || previous != key || prev.Launch == "" || prev.DeploymentID == ref.DeploymentID {
					return out, errors.New("invalid predecessor")
				}
				if _, err := m.load(*prev); err != nil {
					return out, err
				}
			}
			var spec protocol.AppSpec
			if err := protocol.Decode(bytes.NewReader(*cmd.Spec), &spec); err != nil {
				return out, err
			}
			return m.createApplication(ctx, ref, spec)
		}
		if op == protocol.Update {
			return out, protocol.ErrUnsupported
		}
		var spec protocol.SandboxSpec
		if err := protocol.Decode(bytes.NewReader(*cmd.Spec), &spec); err != nil {
			return out, err
		}
		return m.createTool(ctx, ref, spec)
	case protocol.Logs:
		if cmd.Purpose != protocol.Application || ref.Container == "" {
			return out, protocol.ErrUnsupported
		}
		_, c, err := m.resolve(ctx, ref)
		if err != nil {
			return out, err
		}
		out.Logs, err = m.Engine.Logs(ctx, c)
		return out, err
	case protocol.Inspect:
		return m.inspect(ctx, ref, cmd.Probe)
	case protocol.Start, protocol.Restart, protocol.Stop, protocol.Remove:
		if ref.Launch == "" {
			return out, errors.New("unbound instance mutation")
		}
	default:
		return out, protocol.ErrUnsupported
	}
	switch op {
	case protocol.Start:
		return m.start(ctx, ref)
	case protocol.Restart:
		if cmd.Purpose == protocol.Build {
			return out, protocol.ErrUnsupported
		}
		if err := m.stop(ctx, ref); err != nil {
			return out, err
		}
		return m.start(ctx, ref)
	case protocol.Stop:
		err = m.stop(ctx, ref)
	case protocol.Remove:
		err = m.remove(ctx, ref)
	}
	return out, err
}

// allocate applies the invariant isolation settings after purpose-specific admission.
func (m *Manager) allocate(ctx context.Context, s *receipt, name string, spec docker.ContainerSpec) error {
	spec.HostConfig.CapDrop = []string{"ALL"}
	spec.HostConfig.SecurityOpt = []string{"no-new-privileges:true"}
	id, err := m.Engine.CreateContainer(ctx, name, spec)
	if err != nil {
		return err
	}
	s.Container = id
	if s.AppID != 0 {
		return m.persist(s)
	}
	return nil
}

// resolve verifies immutable identity before using a container, even during orphan cleanup.
func (m *Manager) resolve(ctx context.Context, ref protocol.Ref) (*receipt, docker.Container, error) {
	s := &receipt{Ref: ref}
	if ref.AppID != 0 {
		saved, err := m.load(ref)
		if err != nil {
			return s, docker.Container{}, err
		}
		s = saved
		if s.Container == "" {
			return s, docker.Container{}, docker.ErrNotFound
		}
	} else if ref.Container == "" {
		return s, docker.Container{}, errors.New("missing execution container")
	}
	c, err := m.Engine.Container(ctx, s.Container)
	if err != nil {
		return s, c, err
	}
	l := c.Config.Labels
	if ref.AppID != 0 {
		if l[label] != s.Launch || c.Image != s.Image {
			return s, c, errors.New("application ownership mismatch")
		}
	} else if l[ownerLabel] != m.Tools.owner || l[workspaceLabel] != ref.WorkspaceID || l[rootLabel] != ref.RootKey || l[buildLabel] != ref.BuildID || l[leaseLabel] != ref.Launch {
		return s, c, errors.New("execution ownership mismatch")
	}
	return s, c, nil
}

// inspect keeps a lost application's launch receipt available for private-network recovery.
func (m *Manager) inspect(ctx context.Context, ref protocol.Ref, probe bool) (protocol.Instance, error) {
	s, c, err := m.resolve(ctx, ref)
	out := protocol.Instance{Ref: s.Ref}
	if ref.AppID != 0 && (errors.Is(err, docker.ErrNotFound) || ref.Launch == "" && errors.Is(err, os.ErrNotExist)) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	if ref.AppID != 0 {
		return m.inspectApplication(ctx, s, c, probe)
	}
	if c.State.Running {
		network := m.Tools.Network
		if c.Config.Labels[offlineLabel] == "true" {
			network = "none"
		}
		if _, ok := c.NetworkSettings.Networks[network]; !ok || len(c.NetworkSettings.Networks) != 1 {
			return out, errors.New("sandbox network mismatch")
		}
		out.Running = true
		out.TokenDigest = c.Config.Labels[tokenLabel]
	}
	return out, nil
}

// start authorizes jobs only after checking the exact running generation and its attachment.
func (m *Manager) start(ctx context.Context, ref protocol.Ref) (protocol.Instance, error) {
	out, err := m.inspect(ctx, ref, true)
	if err != nil || out.Ready {
		return out, err
	}
	if out.Container == "" {
		return out, errors.New("missing runtime container")
	}
	if !out.Running {
		if err := m.Engine.Start(ctx, out.Container); err != nil {
			return out, err
		}
		out, err = m.inspect(ctx, ref, false)
		if err != nil {
			return out, err
		}
		if !out.Running {
			return out, errors.New("instance exited during startup")
		}
	}
	if ref.AppID == 0 {
		if err := m.Executor.Bind(out.Ref, out.TokenDigest); err != nil {
			return out, err
		}
		out.Ready = true
		return out, nil
	}
	s, err := m.load(ref)
	if err != nil {
		return out, err
	}
	s.Ready = true
	out.Ready = true
	return out, m.persist(s)
}

// stop revokes execution before stopping the instance. Keep the app bridge until route withdrawal.
func (m *Manager) stop(ctx context.Context, ref protocol.Ref) error {
	s, c, err := m.resolve(ctx, ref)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil && !errors.Is(err, docker.ErrNotFound) {
		return err
	}
	grace := 10
	if ref.AppID == 0 {
		m.Executor.Unbind(ref)
		grace = 2
	}
	if c.State.Running {
		if err := m.Engine.Stop(ctx, s.Container, grace); err != nil {
			return err
		}
	}
	if ref.AppID != 0 && s.Container != "" {
		s.Ready = false
		return m.persist(s)
	}
	return nil
}

// remove never forces a running instance down or deletes unconfirmed allocations.
func (m *Manager) remove(ctx context.Context, ref protocol.Ref) error {
	s, c, err := m.resolve(ctx, ref)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil && !errors.Is(err, docker.ErrNotFound) {
		return err
	}
	if c.State.Running {
		return errors.New("stop instance before removal")
	}
	if ref.AppID == 0 {
		m.Executor.Unbind(ref)
	}
	if err == nil {
		// Before first start, Docker has not armed automatic removal yet.
		if ref.BuildID != "" && c.HostConfig.AutoRemove && c.State.Status != "created" {
			return m.Engine.WaitRemoved(ctx, s.Container)
		}
		if err := m.Engine.RemoveContainer(ctx, s.Container); err != nil {
			return err
		}
	} else if s.Container == "" {
		found, err := m.Engine.Containers(ctx, label+"="+s.Launch)
		if err != nil {
			return err
		}
		if len(found) > 0 {
			return errors.New("unconfirmed application allocation")
		}
	}
	if ref.AppID != 0 {
		return m.releaseNetwork(ctx, s)
	}
	return nil
}

// ServeHTTP returns no Docker details or secret-bearing command bodies to callers on failure.
func (m *Manager) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var cmd protocol.Command[json.RawMessage]
	if err := protocol.Decode(r.Body, &cmd); err != nil {
		http.Error(w, "invalid command", http.StatusBadRequest)
		return
	}
	timeout := 90 * time.Second
	if cmd.Operation == protocol.Packages {
		timeout = 10 * time.Minute
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	result, err := m.execute(ctx, cmd)
	if err != nil {
		if errors.Is(err, protocol.ErrImage) {
			http.Error(w, "invalid image", http.StatusUnprocessableEntity)
			return
		}
		if errors.Is(err, protocol.ErrTargetResolution) {
			http.Error(w, "target resolution failed", http.StatusBadGateway)
			return
		}
		if errors.Is(err, protocol.ErrNetworkDenied) {
			http.Error(w, "network denied", http.StatusForbidden)
			return
		}
		if errors.Is(err, protocol.ErrUnsupported) {
			http.Error(w, "unsupported operation", http.StatusNotImplemented)
			return
		}
		slog.Error("deployment failed", "operation", cmd.Operation, "error", err)
		http.Error(w, "deployment failed", http.StatusConflict)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(result); err != nil {
		slog.Warn("deployment response lost", "error", err)
	}
}
