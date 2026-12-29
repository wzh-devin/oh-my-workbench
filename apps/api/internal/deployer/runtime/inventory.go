package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
)

const imageFile = "sandbox-images.json"

var localImage = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]*(?::[0-9]+)?(?:/[a-z0-9][a-z0-9._-]*)*:[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$`)

// images merges node defaults and manually pinned tools. Node policy takes precedence.
func (m *Manager) images() ([]string, []protocol.ImageGrant, error) {
	names, err := m.presetImages()
	if err != nil {
		return nil, nil, err
	}
	file, err := os.Open(filepath.Join(m.Root, imageFile))
	if errors.Is(err, os.ErrNotExist) {
		return names, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	defer file.Close()
	var records []protocol.ImageGrant
	if err = protocol.Decode(file, &records); err != nil {
		return nil, nil, err
	}
	managed := make([]protocol.ImageGrant, 0, len(records))
	for _, g := range records {
		if utf8.RuneCountInString(g.Description) > 160 || !localImage.MatchString(g.Name) || !strings.HasPrefix(g.Digest, "sha256:") || !docker.FullID.MatchString(strings.TrimPrefix(g.Digest, "sha256:")) {
			return nil, nil, protocol.ErrImage
		}
		if !slices.Contains(names, g.Name) {
			names = append(names, g.Name)
			managed = append(managed, g)
		}
	}
	return names, managed, nil
}

// changeImage pins local images on registration and edits metadata without resolving a mutable tag again.
func (m *Manager) changeImage(ctx context.Context, op protocol.Operation, grant protocol.ImageGrant) error {
	grant.Description = strings.TrimSpace(grant.Description)
	if utf8.RuneCountInString(grant.Description) > 160 || len(grant.Name) > 255 || !localImage.MatchString(grant.Name) {
		return protocol.ErrImage
	}
	m.imageLock.Lock()
	defer m.imageLock.Unlock()
	names, managed, err := m.images()
	if err != nil {
		return err
	}
	if op == protocol.RegisterImage {
		if grant.Digest != "" || slices.Contains(names, grant.Name) || len(managed) >= 256 {
			return protocol.ErrImage
		}
		id, err := m.Engine.Image(ctx, grant.Name, "linux/"+runtime.GOARCH)
		if err != nil {
			return errors.Join(protocol.ErrImage, err)
		}
		grant.Digest = id
		managed = append(managed, grant)
	} else {
		pos := slices.IndexFunc(managed, func(record protocol.ImageGrant) bool {
			return record.Name == grant.Name && record.Digest == grant.Digest
		})
		if pos < 0 {
			return protocol.ErrImage
		}
		switch op {
		case protocol.DescribeImage:
			managed[pos].Description = grant.Description
		case protocol.RemoveImage:
			managed = slices.Delete(managed, pos, pos+1)
		default:
			return protocol.ErrUnsupported
		}
	}
	if err := m.writeState(imageFile, managed); err != nil {
		return err
	}
	// Publish the grant before the background reader checks node policy.
	switch op {
	case protocol.RegisterImage:
		go func() {
			if _, err := m.imagePackages(context.Background(), grant.Name); err != nil {
				slog.Warn("cannot prewarm registered image", "image", grant.Name, "error", err)
			}
		}()
	case protocol.RemoveImage:
		go m.pruneImagePackages()
	}
	return nil
}

// inventory reports only this worker's tool containers and receipt-bound application instances.
// Never expose launch credentials, mount paths, Docker labels or raw environment variables.
func (m *Manager) inventory(ctx context.Context) ([]protocol.RunningInstance, error) {
	var result []protocol.RunningInstance
	tools, err := m.Engine.Containers(ctx, ownerLabel+"="+m.Tools.owner)
	if err != nil {
		return nil, err
	}
	add := func(ref protocol.Ref, purpose protocol.Purpose, owner, image string) error {
		if _, err := m.owner(purpose, ref); err != nil {
			return err
		}
		_, c, err := m.resolve(ctx, ref)
		if errors.Is(err, docker.ErrNotFound) || errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if !c.State.Running {
			return nil
		}
		if image == "" {
			image = c.Image
		}
		result = append(result, protocol.RunningInstance{Container: c.ID, Owner: owner, Purpose: purpose, Image: image, Started: c.State.StartedAt, CPUMilli: c.HostConfig.NanoCpus / 1_000_000, MemoryMiB: c.HostConfig.Memory >> 20, Offline: c.HostConfig.NetworkMode == "none"})
		return nil
	}
	for _, t := range tools {
		l := t.Labels
		ref := protocol.Ref{BuildID: l[buildLabel], Container: t.ID, Launch: l[leaseLabel], WorkspaceID: l[workspaceLabel], RootKey: l[rootLabel]}
		purpose, owner := protocol.Workspace, ref.WorkspaceID
		if ref.BuildID != "" {
			purpose, owner = protocol.Build, ref.BuildID
		}
		if err = add(ref, purpose, owner, l[imageLabel]); err != nil {
			return nil, err
		}
	}
	files, err := os.ReadDir(m.Root)
	if err != nil {
		return nil, err
	}
	for _, file := range files {
		prefix, ok := strings.CutSuffix(file.Name(), ".json")
		if !ok {
			continue
		}
		id, err := strconv.ParseInt(prefix, 10, 64)
		if err != nil || id <= 0 {
			continue
		}
		data, err := os.ReadFile(filepath.Join(m.Root, file.Name()))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var r receipt
		if err = json.Unmarshal(data, &r); err != nil {
			return nil, err
		}
		if r.DeploymentID != id || r.Container == "" {
			continue
		}
		if err = add(r.Ref, protocol.Application, strconv.FormatInt(r.AppID, 10), r.Image); err != nil {
			return nil, err
		}
	}
	return result, nil
}
