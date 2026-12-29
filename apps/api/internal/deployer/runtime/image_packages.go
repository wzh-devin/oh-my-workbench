package runtime

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
)

const imagePackageDir = "image-packages"

// imagePackageFile shares results across aliases and invalidates them when the scanner changes.
func imagePackageFile(image string) string {
	return fmt.Sprintf("%x.json", sha256.Sum256([]byte(image+"\x00"+scanScript)))
}

// validImageSnapshot accepts an empty scan but never exposes a workspace record from disk.
func (state packageState) validImageSnapshot() bool {
	if state.Scanned == nil || state.Items == nil {
		return false
	}
	for _, item := range state.Items {
		if item.Scope != protocol.ImageScope || item.Source != protocol.SourceImage || !item.Package.Valid() || item.Bin != "" {
			return false
		}
	}
	return true
}

// imagePackages resolves approval and mutable tags before sharing a read or scan by immutable ID.
func (m *Manager) imagePackages(ctx context.Context, name string) (*protocol.PackageInventory, error) {
	image, err := m.toolImage(ctx, protocol.Environment{Image: name})
	if err != nil {
		return nil, err
	}
	result := m.imageScans.DoChan(image, func() (any, error) {
		file := filepath.Join(imagePackageDir, imagePackageFile(image))
		state, err := m.packageState(file)
		if err != nil {
			slog.Warn("cannot read image inventory, rebuilding", "image", image, "error", err)
		} else if state.validImageSnapshot() {
			return &protocol.PackageInventory{Items: state.Items, Scanned: state.Scanned}, nil
		}

		// A closed dialog must not cancel a scan shared with prewarming or another reader.
		scan, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		inventory, err := m.scanImagePackages(scan, image)
		if err != nil {
			return nil, err
		}
		if err = os.MkdirAll(filepath.Join(m.Root, imagePackageDir), 0700); err == nil {
			err = m.writeState(file, packageState{Items: inventory.Items, Scanned: inventory.Scanned})
		}
		if err != nil {
			slog.Warn("cannot save image inventory", "image", image, "error", err)
		} else {
			// A registration can be removed or a preset retagged while the scan is running.
			go m.pruneImagePackages()
		}
		return inventory, nil
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case r := <-result:
		if r.Err != nil {
			return nil, r.Err
		}
		return r.Val.(*protocol.PackageInventory), nil
	}
}

// WarmImagePackages fills missing snapshots serially so startup does not launch all images at once.
func (m *Manager) WarmImagePackages() {
	names, _, err := m.images()
	if err != nil {
		slog.Warn("cannot load image catalog for prewarming", "error", err)
		return
	}
	m.pruneImagePackages()
	for _, name := range names {
		if _, err := m.imagePackages(context.Background(), name); err != nil {
			slog.Warn("cannot prewarm image inventory", "image", name, "error", err)
		}
	}
}

// pruneImagePackages retains snapshots referenced by any preset or pinned registration.
func (m *Manager) pruneImagePackages() {
	dir := filepath.Join(m.Root, imagePackageDir)
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return
	}
	if err != nil {
		slog.Warn("cannot list image inventories", "error", err)
		return
	}
	names, managed, err := m.images()
	if err != nil {
		slog.Warn("cannot load image catalog for cleanup", "error", err)
		return
	}
	pinned := make(map[string]string, len(managed))
	for _, grant := range managed {
		pinned[grant.Name] = grant.Digest
	}
	keep := make(map[string]bool, len(names))
	for _, name := range names {
		if id, ok := pinned[name]; ok {
			keep[imagePackageFile(id)] = true
			continue
		}
		id, err := m.Engine.Image(context.Background(), name, "linux/"+runtime.GOARCH)
		if errors.Is(err, docker.ErrNotFound) {
			continue
		}
		if err != nil {
			slog.Warn("cannot resolve preset for inventory cleanup", "error", err)
			return
		}
		keep[imagePackageFile(id)] = true
	}
	for _, entry := range entries {
		name := entry.Name()
		id, ok := strings.CutSuffix(name, ".json")
		if !ok || !docker.FullID.MatchString(id) || keep[name] {
			continue
		}
		if err := os.Remove(filepath.Join(dir, name)); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("cannot remove unused image inventory", "error", err)
		}
	}
}
