package runtime

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
)

const (
	imageLabel     = "omw.tool_image"
	ownerLabel     = "omw.managed_by"
	workspaceLabel = "omw.workspace_id"
	rootLabel      = "omw.root_key"
	buildLabel     = "omw.build_id"
	leaseLabel     = "omw.lease"
	offlineLabel   = "omw.offline"
	tokenLabel     = "omw.token_digest"
	specLabel      = "omw.spec_digest"
)

var identifier = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`)

// Tools holds node-owned mount roots and defaults. Applications never inherit these settings.
type Tools struct {
	Home, Network, Image string
	owner                string
	presets              []string
}

// NewTools scopes mounts to one installation and keeps the default image first in its catalog.
func NewTools(home, network, image string, presets ...string) (*Tools, error) {
	if !path.IsAbs(home) || path.Clean(home) == "/" || network == "" || network == "host" || strings.HasPrefix(network, "container:") || image == "" || strings.ContainsAny(home, ":\x00") {
		return nil, errors.New("invalid sandbox settings")
	}
	home = path.Clean(home)
	images := []string{image}
	for _, name := range presets {
		if !localImage.MatchString(name) || len(name) > 255 {
			return nil, protocol.ErrImage
		}
		if !slices.Contains(images, name) {
			images = append(images, name)
		}
	}
	return &Tools{Home: home, Network: network, Image: image, presets: images, owner: fmt.Sprintf("omw-sandbox-%x", sha256.Sum256([]byte(home+"\x00"+network)))}, nil
}

// createTool resolves toolchain policy before allocating a workspace or an isolated build copy.
func (m *Manager) createTool(ctx context.Context, r protocol.Ref, spec protocol.SandboxSpec) (protocol.Instance, error) {
	var zero protocol.Instance
	if r.Container != "" || !docker.FullID.MatchString(spec.Token) {
		return zero, errors.New("invalid sandbox creation")
	}
	t := m.Tools
	env := spec.Environment.WithDefaults()
	if env.Image == "" {
		env.Image = t.Image
	}
	image, err := m.toolImage(ctx, env)
	if err != nil {
		return zero, err
	}
	raw, err := json.Marshal(env)
	if err != nil {
		return zero, err
	}
	labels := map[string]string{
		imageLabel: env.Image, ownerLabel: t.owner, workspaceLabel: r.WorkspaceID, rootLabel: r.RootKey,
		buildLabel: r.BuildID, leaseLabel: r.Launch, offlineLabel: strconv.FormatBool(env.Offline),
		tokenLabel: fmt.Sprintf("%x", sha256.Sum256([]byte(spec.Token))),
		specLabel:  fmt.Sprintf("%x", sha256.Sum256(raw)),
	}
	owner, name := workspaceLabel, t.owner+"-"+r.WorkspaceID
	if r.BuildID != "" {
		owner, name = buildLabel, t.owner+"-build-"+r.BuildID
	}
	existing, err := m.Engine.Containers(ctx, ownerLabel+"="+t.owner, owner+"="+labels[owner])
	if err != nil {
		return zero, err
	}
	if len(existing) > 0 {
		if len(existing) != 1 || existing[0].Labels[tokenLabel] != labels[tokenLabel] || existing[0].Labels[specLabel] != labels[specLabel] {
			return zero, errors.New("execution lease conflict")
		}
		r.Container = existing[0].ID
		return m.inspect(ctx, r, false)
	}
	// Override image startup, including old daemon images. The worker alone holds the execution credential.
	config := t.container(r, env, image, labels)
	s := &receipt{Ref: r}
	err = m.allocate(ctx, s, name, config)
	return protocol.Instance{Ref: s.Ref}, err
}

// toolImage resolves only a preset or a pinned grant before any persistent data is mounted.
func (m *Manager) toolImage(ctx context.Context, env protocol.Environment) (string, error) {
	t := m.Tools
	if env.Image == "" {
		env.Image = t.Image
	}
	if err := env.Validate(); err != nil {
		return "", err
	}
	imageRef := env.Image
	if env.Image != t.Image {
		images, managed, err := m.images()
		if err != nil {
			return "", err
		}
		// A mutable local tag must not silently substitute a different toolchain.
		for _, grant := range managed {
			if grant.Name == env.Image {
				imageRef = grant.Digest
				break
			}
		}
		if !slices.Contains(images, env.Image) {
			return "", protocol.ErrEnvironment
		}
	}
	return m.Engine.Image(ctx, imageRef, "linux/"+runtime.GOARCH)
}

// workspacePrefix binds every image-specific home to the same workspace deletion boundary.
func (t *Tools) workspacePrefix(r protocol.Ref) string {
	return fmt.Sprintf("%s-ws-%x-", t.owner, sha256.Sum256([]byte(r.WorkspaceID+"\x00"+r.RootKey)))
}

// volumes separates workspace homes and read-only shared tools by installation and immutable image.
func (t *Tools) volumes(r protocol.Ref, image string) (string, string) {
	digest := sha256.Sum256([]byte(image))
	return fmt.Sprintf("%s%x", t.workspacePrefix(r), digest), fmt.Sprintf("%s-shared-%x", t.owner, digest)
}

// container mounts persistent data only for workspace owners. Builds and image scans get empty scratch space.
func (t *Tools) container(r protocol.Ref, env protocol.Environment, image string, labels map[string]string) docker.ContainerSpec {
	vars := []string{"WORKSPACE_DIR=/workspace"}
	for k, v := range env.Env {
		vars = append(vars, k+"="+v)
	}
	host := docker.HostConfig{Init: true, NetworkMode: t.Network, Memory: int64(env.MemoryMiB) << 20, NanoCpus: int64(env.CPUMilli) * 1_000_000, PidsLimit: 256}
	if env.Offline {
		host.NetworkMode = "none"
	}
	idle := "while :; do sleep 3600 || exit 1; done"
	if r.WorkspaceID == "" {
		// A killed build client cannot leave compute behind indefinitely, even after a worker restart.
		host.AutoRemove = true
		idle = "exec sleep 900"
		host.Tmpfs = map[string]string{"/workspace": "rw,nosuid,nodev,uid=1000,gid=1000,mode=0750"}
	} else {
		vars = append(vars, "SANDBOX_PACKAGES=1")
		home, shared := t.volumes(r, image)
		host.Binds = []string{home + ":/home/sandbox:rw", shared + ":/opt/omw/shared:ro",
			path.Join(t.Home, "workspaces", r.RootKey) + ":/workspace:rw",
			path.Join(t.Home, "plugins") + ":" + path.Join(protocol.SkillHomeDir, "plugins") + ":ro",
			path.Join(t.Home, "state/skill-revisions") + ":" + path.Join(protocol.SkillHomeDir, "state/skill-revisions") + ":ro",
		}
	}
	return docker.ContainerSpec{Image: image, User: "1000:1000", Labels: labels, Env: vars, WorkingDir: "/workspace",
		Entrypoint: []string{"/bin/sh", "-c"}, Cmd: []string{idle}, HostConfig: host, Healthcheck: &docker.Healthcheck{Test: []string{"NONE"}}}
}

// list isolates orphan collection by purpose, including pre-migration workspace labels.
func (m *Manager) list(ctx context.Context, kind protocol.Purpose) (protocol.Instance, error) {
	var out protocol.Instance
	items, err := m.Engine.Containers(ctx, ownerLabel+"="+m.Tools.owner)
	if err != nil {
		return out, err
	}
	for _, item := range items {
		l := item.Labels
		if (l[buildLabel] != "") != (kind == protocol.Build) {
			continue
		}
		ref := protocol.Ref{BuildID: l[buildLabel], Container: item.ID, Launch: l[leaseLabel], WorkspaceID: l[workspaceLabel], RootKey: l[rootLabel]}
		if _, err := m.owner(kind, ref); err != nil {
			return out, err
		}
		out.Items = append(out.Items, ref)
	}
	return out, nil
}

// presetImages merges the live operator list into the node's read-only startup presets.
func (m *Manager) presetImages() ([]string, error) {
	images := slices.Clone(m.Tools.presets)
	file, err := os.Open(path.Join(m.Root, "tools.json"))
	if errors.Is(err, os.ErrNotExist) {
		return images, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var grants struct {
		Images []string `json:"images"`
	}
	if err := protocol.Decode(file, &grants); err != nil {
		return nil, err
	}
	for _, image := range grants.Images {
		if strings.TrimSpace(image) == "" {
			return nil, protocol.ErrEnvironment
		}
		if !slices.Contains(images, image) {
			images = append(images, image)
		}
	}
	return images, nil
}
