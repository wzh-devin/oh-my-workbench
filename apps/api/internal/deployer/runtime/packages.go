package runtime

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"hash/maphash"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/executor"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
)

//go:embed package-scan.sh
var scanScript string

//go:embed package-apt.sh
var aptScript string

//go:embed package-versions.sh
var versionsScript string

//go:embed package-change.sh
var changeScript string

// packageState lives outside writable mounts. Only the worker can attribute an install to a user or chat.
type packageState struct {
	Confirm bool                        `json:"confirm"`
	Events  []protocol.PackageEvent     `json:"events"`
	Items   []protocol.InstalledPackage `json:"items"`
	Scanned *time.Time                  `json:"scanned,omitempty"`
}

// packageState reads the last observation without running software from an idle workspace.
func (m *Manager) packageState(file string) (packageState, error) {
	var state packageState
	f, err := os.Open(filepath.Join(m.Root, file))
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}
	if err != nil {
		return state, err
	}
	defer f.Close()
	err = protocol.Decode(f, &state)
	return state, err
}

// AgentPackages binds every request to the execution lease. The agent cannot choose a mount, image or actor.
func (m *Manager) AgentPackages(ctx context.Context, ref protocol.Ref, req protocol.PackageRequest, session string, approved, ask bool) (*protocol.PackageInventory, error) {
	if !identifier.MatchString(session) || ref.BuildID != "" || ref.Container == "" {
		return nil, protocol.ErrUnsupported
	}
	return m.packages(ctx, ref, protocol.PackageSpec{Request: req}, session, approved, ask)
}

// packages serializes scans and mutations against the exact workspace and read-only shared store.
func (m *Manager) packages(ctx context.Context, ref protocol.Ref, spec protocol.PackageSpec, session string, approved, ask bool) (*protocol.PackageInventory, error) {
	req := spec.Request
	shared := req.Scope == protocol.SharedScope
	lock := &m.packageLocks[maphash.String(lockSeed, ref.WorkspaceID)%uint64(len(m.packageLocks))]
	lock.Lock()
	defer lock.Unlock()
	if shared {
		m.sharedLock.Lock()
		defer m.sharedLock.Unlock()
	} else {
		m.sharedLock.RLock()
		defer m.sharedLock.RUnlock()
	}
	var image string
	var err error
	if ref.Container != "" {
		_, c, e := m.resolve(ctx, ref)
		if e != nil {
			return nil, e
		}
		image = c.Image
		if shared {
			ref.Container = ""
			spec.Environment.Offline = c.HostConfig.NetworkMode == "none"
			spec.Environment.CPUMilli = int(c.HostConfig.NanoCpus / 1000000)
			spec.Environment.MemoryMiB = int(c.HostConfig.Memory >> 20)
		}
	} else {
		image, err = m.toolImage(ctx, spec.Environment)
		if err != nil {
			return nil, err
		}
	}
	home, common := m.Tools.volumes(ref, image)
	local, err := m.packageState(home + ".json")
	if err != nil {
		return nil, err
	}
	global, err := m.packageState(common + ".json")
	if err != nil {
		return nil, err
	}
	// Separate project snapshots keep a scan in one subdirectory from evicting another's dependencies.
	projectFile := fmt.Sprintf("%sproject-%x.json", m.Tools.workspacePrefix(ref), sha256.Sum256([]byte(image+"\x00"+req.Project)))
	project, err := m.packageState(projectFile)
	if err != nil {
		return nil, err
	}
	out := &protocol.PackageInventory{Confirm: local.Confirm, Items: []protocol.InstalledPackage{}}
	if req.Action == protocol.PackagePolicy {
		local.Confirm = *req.Confirm
		out.Confirm = local.Confirm
		if err = m.writeState(home+".json", local); err != nil {
			return nil, err
		}
	}
	if req.Action != protocol.PackageSnapshot && req.Action != protocol.PackagePolicy {
		if ref.Container == "" {
			cfg := m.Tools.container(ref, spec.Environment.WithDefaults(), image, nil)
			if shared {
				// Never expose the project, its variables or plugins to the shared volume's writer.
				cfg.HostConfig.Binds = []string{common + ":/opt/omw/shared:rw"}
				cfg.HostConfig.Tmpfs = map[string]string{"/workspace": "rw,nosuid,nodev,uid=1000,gid=1000,mode=0750"}
				cfg.Env = []string{"SANDBOX_PACKAGES=1"}
			}
			container, stop, err := m.packageWorker(ctx, cfg)
			if err != nil {
				return nil, err
			}
			defer stop()
			ref.Container = container
		}
		if req.Action == protocol.PackageVersions {
			out.Versions, err = m.registryVersions(ctx, ref.Container, req)
			if err != nil {
				out.Error = err.Error()
			}
			return out, nil
		}
		state, file := &local, home+".json"
		if shared {
			state, file = &global, common+".json"
			req.Project = ""
		} else {
			local.Items = append(local.Items, project.Items...)
		}
		m.syncPackages(ctx, ref.Container, req, state, out, session, approved, ask)
		if !shared {
			project.Items = nil
			for _, it := range local.Items {
				if it.Scope == protocol.ProjectScope {
					project.Items = append(project.Items, it)
				}
			}
			local.Items = slices.DeleteFunc(local.Items, func(it protocol.InstalledPackage) bool { return it.Scope == protocol.ProjectScope })
			if out.Error == "" {
				project.Scanned = local.Scanned
				if err = m.writeState(projectFile, project); err != nil {
					return nil, err
				}
			}
		}
		if err = m.writeState(file, state); err != nil {
			return nil, err
		}
	}
	out.Scanned = project.Scanned
	// Keep managed tools and project dependencies ahead of the image's many bundled libraries.
	out.Items = append(out.Items, local.Items...)
	out.Items = append(out.Items, global.Items...)
	out.Items = append(out.Items, project.Items...)
	slices.SortStableFunc(out.Items, func(a, b protocol.InstalledPackage) int {
		if (a.Scope == protocol.ImageScope) == (b.Scope == protocol.ImageScope) {
			return 0
		}
		if a.Scope == protocol.ImageScope {
			return 1
		}
		return -1
	})
	out.Events = append(local.Events, global.Events...)
	slices.SortStableFunc(out.Events, func(a, b protocol.PackageEvent) int { return b.At.Compare(a.At) })
	return out, nil
}

// missingManager identifies the prerequisite for both registry queries and package changes.
func missingManager(manager protocol.PackageManager) string {
	switch manager {
	case protocol.NPM:
		return "缺少 Node.js 或 npm，请先在「开发工具」中安装 node，再安装 npm 依赖"
	case protocol.Pip:
		return "缺少 Python 或 pip，请先在「开发工具」中安装 python，再安装 pip 依赖"
	case protocol.APT:
		return "此镜像未提供 APT，请选择 Debian 或 Ubuntu 工具镜像"
	default:
		return "此镜像未提供 mise，请选择支持 mise 的工具镜像"
	}
}

// registryVersions accepts only release identifiers from untrusted registry output.
func (m *Manager) registryVersions(ctx context.Context, container string, req protocol.PackageRequest) ([]string, error) {
	var versions []string
	// A registry query is bounded independently of large installation downloads.
	lookup, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	vars := protocol.Variables{"SANDBOX_MANAGER": string(req.Manager), "SANDBOX_NAME": req.Name, "SANDBOX_ACTION": string(req.Action)}
	script := versionsScript
	if req.Manager == protocol.APT {
		script = aptScript
	}
	raw, code, err := executor.PackageCommand(lookup, m.Engine, container, req.Project, script, vars)
	if code == 20 {
		return nil, errors.New(missingManager(req.Manager))
	}
	if err == nil && code == 0 {
		seen := make(map[string]bool)
		for v := range strings.SplitSeq(raw, "\n") {
			if !seen[v] && req.Manager.ValidVersion(v) {
				versions = append(versions, v)
				seen[v] = true
			}
		}
	}
	if len(versions) == 0 {
		return nil, errors.New("未查到可用版本，请检查包名、工具镜像和网络，或手动输入完整版本")
	}
	return versions, nil
}

// scanImagePackages probes the resolved image ID offline without workspace or shared mounts.
func (m *Manager) scanImagePackages(ctx context.Context, image string) (*protocol.PackageInventory, error) {
	env := protocol.Environment{Offline: true}
	cfg := m.Tools.container(protocol.Ref{}, env.WithDefaults(), image, nil)
	cfg.Env = []string{"SANDBOX_PACKAGES=1"}
	container, stop, err := m.packageWorker(ctx, cfg)
	if err != nil {
		return nil, err
	}
	defer stop()
	var state packageState
	req := protocol.PackageRequest{Action: protocol.PackageScan, Package: protocol.Package{Scope: protocol.ImageScope}}
	vars := protocol.Variables{"SANDBOX_SCOPE": string(req.Scope), "SANDBOX_ACTION": string(req.Action)}
	if _, err = m.scanPackages(ctx, container, req, &state, vars); err != nil {
		return nil, err
	}
	return &protocol.PackageInventory{Items: state.Items, Scanned: state.Scanned}, nil
}

// packageWorker runs a short-lived package command without issuing an execution lease.
func (m *Manager) packageWorker(ctx context.Context, cfg docker.ContainerSpec) (string, func(), error) {
	cfg.HostConfig.AutoRemove = true
	cfg.Cmd = []string{"exec sleep 660"}
	tmp := &receipt{}
	if err := m.allocate(ctx, tmp, "", cfg); err != nil {
		return "", nil, err
	}
	cleanupWorker := func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := m.Engine.Stop(cleanup, tmp.Container, 0); err != nil && !errors.Is(err, docker.ErrNotFound) {
			slog.Warn("package worker stop failed", "error", err)
		}
		if err := m.Engine.WaitRemoved(cleanup, tmp.Container); err != nil {
			slog.Warn("package worker removal failed", "error", err)
		}
	}
	if err := m.Engine.Start(ctx, tmp.Container); err != nil {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return "", nil, errors.Join(err, m.Engine.RemoveContainer(cleanup, tmp.Container))
	}

	return tmp.Container, cleanupWorker, nil
}

// syncPackages derives availability from installed files before reuse and verifies the result of each mutation.
func (m *Manager) syncPackages(ctx context.Context, container string, req protocol.PackageRequest, state *packageState, out *protocol.PackageInventory, session string, approved, ask bool) {
	vars := protocol.Variables{"SANDBOX_SCOPE": string(req.Scope), "SANDBOX_NAME": req.Name, "SANDBOX_VERSION": req.Version, "SANDBOX_MANAGER": string(req.Manager), "SANDBOX_ACTION": string(req.Action)}
	actor := protocol.SourceUser
	if session != "" {
		actor = protocol.SourceAgent
	}
	event := protocol.PackageEvent{InstalledPackage: protocol.InstalledPackage{Package: req.Package, Source: actor}, Action: req.Action, Project: req.Project, Session: session}
	found, err := m.scanPackages(ctx, container, req, state, vars)
	if err != nil {
		out.Error = "无法读取工具，请检查项目目录、工具镜像及文件权限"
		return
	}
	switch {
	case req.Action == protocol.PackageScan:
		return
	case req.Action == protocol.PackageInstall && found:
		event.Action = protocol.PackageReuse
	case (req.Action == protocol.PackageRemove || req.Action == protocol.PackageActivate) && !found:
		out.Error = "版本已变化，请重新扫描"
	case session != "" && !approved && (ask || state.Confirm):
		out.NeedsApproval = true
		return
	default:
		script := changeScript
		if req.Manager == protocol.APT {
			script = aptScript
		}
		selected, code, err := executor.PackageCommand(ctx, m.Engine, container, req.Project, script, vars)
		if req.Manager == protocol.Mise && err == nil && code == 0 && req.Action == protocol.PackageInstall {
			req.Version = strings.TrimSpace(selected)
		}
		if err != nil || code != 0 {
			out.Error = "操作失败，请检查网络、版本、安装权限及软件源"
			switch code {
			case 25:
				out.Error = "当前 APT 软件源中没有这个版本，请核对包名并重新选择版本"
			case 24:
				out.Error = "当前镜像的工具目录不可写，请使用支持 UID 1000 的工具镜像"
			case 23:
				out.Error = "请填写工具源提供的完整版本号，或扫描查看已下载的版本"
			case 22:
				out.Error = "项目的 .venv 已存在但缺少 Python，请检查虚拟环境"
			case 20:
				out.Error = missingManager(req.Manager)
			}
		} else if present, e := m.scanPackages(ctx, container, req, state, vars); e != nil || present != (req.Action != protocol.PackageRemove) {
			out.Error = "未能验证操作结果，请重新扫描并核对完整版本号"
		} else if req.Action == protocol.PackageInstall {
			for i, it := range state.Items {
				if it.Manager == req.Manager && it.Scope == req.Scope && it.MatchesName(req.Name) && it.Version == req.Version {
					state.Items[i].Source = actor
					event.Package = it.Package
				}
			}
		}
	}
	event.Error = out.Error
	event.At = time.Now().UTC()
	out.Outcome = event.Action
	state.Events = append([]protocol.PackageEvent{event}, state.Events[:min(len(state.Events), 99)]...)
}

// purgePackages waits for package writers and leaves all shared installations and other workspaces intact.
func (m *Manager) purgePackages(ctx context.Context, ref protocol.Ref) error {
	lock := &m.packageLocks[maphash.String(lockSeed, ref.WorkspaceID)%uint64(len(m.packageLocks))]
	lock.Lock()
	defer lock.Unlock()
	prefix := m.Tools.workspacePrefix(ref)
	if err := m.Engine.RemoveHomes(ctx, prefix); err != nil {
		return err
	}
	entries, err := os.ReadDir(m.Root)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), prefix) || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		if err := os.Remove(filepath.Join(m.Root, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}

// scanPackages reconciles worker-owned provenance with observed files. A package can be visible from another scope, but only an exact scope match may be removed.
func (m *Manager) scanPackages(ctx context.Context, container string, req protocol.PackageRequest, state *packageState, vars protocol.Variables) (bool, error) {
	shared := req.Scope == protocol.SharedScope
	text, code, err := executor.PackageCommand(ctx, m.Engine, container, req.Project, scanScript, vars)
	if err != nil {
		return false, err
	}
	if code != 0 {
		return false, fmt.Errorf("package scan exited %d", code)
	}
	items := []protocol.InstalledPackage{}
	known := map[protocol.Package]protocol.PackageSource{}
	for _, it := range state.Items {
		known[it.Package] = it.Source
	}
	seen := map[protocol.Package]bool{}
	found := false
	for line := range strings.SplitSeq(text, "\n") {
		f := strings.Split(line, "\t")
		if len(f) != 4 && len(f) != 6 {
			continue
		}
		p := protocol.Package{Manager: protocol.PackageManager(f[0]), Name: f[1], Version: f[2], Scope: protocol.PackageScope(f[3])}
		if !p.Valid() || !slices.Contains([]protocol.PackageScope{protocol.SharedScope, protocol.WorkspaceScope, protocol.ProjectScope, protocol.ImageScope}, p.Scope) {
			continue
		}
		// Only the image preview supports APK, and it must never return project or home entries.
		if req.Scope == protocol.ImageScope && p.Scope != protocol.ImageScope || p.Manager == protocol.APK && req.Scope != protocol.ImageScope {
			continue
		}
		if seen[p] {
			continue
		}
		seen[p] = true
		// Java distributions can append build metadata to the requested release.
		sameVersion := p.Version == req.Version || req.Action == protocol.PackageInstall && p.Manager == protocol.Mise && p.Name == "java" && strings.HasPrefix(p.Version, req.Version+"+")
		// Image and shared tools are reusable, while project installs must still update their own dependencies.
		reusableTool := req.Action == protocol.PackageInstall && !shared && (req.Manager == protocol.Mise || req.Manager == protocol.APT)
		if p.Manager == req.Manager && p.MatchesName(req.Name) && sameVersion && (p.Scope == req.Scope || reusableTool) {
			found = true
		}
		if (p.Scope == protocol.SharedScope) != shared {
			continue
		}
		src := known[p]
		if src == "" {
			src = protocol.SourceExternal
		}
		if p.Scope == protocol.ImageScope {
			src = protocol.SourceImage
		}
		it := protocol.InstalledPackage{Package: p, Source: src, Active: len(f) == 6 && f[4] == "active"}
		// Derive executable paths from validated coordinates, never from a package's own manifest.
		if len(f) == 6 && p.Manager == protocol.Mise && (p.Scope == protocol.SharedScope || p.Scope == protocol.WorkspaceScope) {
			root := "/home/sandbox/.local/share/mise"
			if p.Scope == protocol.SharedScope {
				root = "/opt/omw/shared"
			}
			it.Bin = filepath.Join(root, "installs", p.Name, p.Version)
			if f[5] == "bin" {
				it.Bin += "/bin"
			}
		}
		items = append(items, it)
		if len(items) > 3000 {
			return false, errors.New("package inventory exceeds limit")
		}
	}
	now := time.Now().UTC()
	state.Items, state.Scanned = items, &now
	return found, nil
}
