// Package deployer owns lifecycle dispatch for the local execution process.
package deployer

import (
	"context"
	"encoding/json"
	"errors"
	"hash/maphash"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
)

// Deployer provides the operations supported by every managed resource.
type Deployer[S any] interface {
	Target(protocol.Ref) (string, error)
	Create(context.Context, protocol.Ref, S) (protocol.Instance, error)
	Start(context.Context, protocol.Ref) (protocol.Instance, error)
	Inspect(context.Context, protocol.Ref, bool) (protocol.Instance, error)
	Stop(context.Context, protocol.Ref) error
	Remove(context.Context, protocol.Ref) error
}

// Updater prepares a replacement without granting it production traffic or write access.
type Updater[S any] interface {
	Update(context.Context, protocol.Ref, protocol.Ref, S) (protocol.Instance, error)
}

// Reloader is available only for strategies with an actual in-place reload contract.
type Reloader interface {
	Reload(context.Context, protocol.Ref) error
}

// Lister enumerates only resources owned by the selected strategy.
type Lister interface {
	List(context.Context) ([]protocol.Ref, error)
}

// DeploymentManager binds one typed entry point to its strategy at startup.
type DeploymentManager[S any] struct {
	Strategy Deployer[S]
	// Fixed stripes bound memory even as deployments and workspace leases accumulate.
	locks [128]sync.RWMutex
}

// Execute serializes mutations of an owner and never translates unsupported actions into restarts.
func (m *DeploymentManager[S]) Execute(ctx context.Context, cmd protocol.Command[S]) (protocol.Instance, error) {
	ref, op := cmd.Ref, cmd.Operation
	out := protocol.Instance{Ref: ref}
	if (op == protocol.Create || op == protocol.Update) != (cmd.Spec != nil) || (op == protocol.Update) != (cmd.Previous != nil) || cmd.Probe && op != protocol.Inspect {
		return out, errors.New("invalid operation parameters")
	}
	if op == protocol.List {
		list, ok := m.Strategy.(Lister)
		if !ok {
			return out, protocol.ErrUnsupported
		}
		if ref != (protocol.Ref{}) {
			return out, errors.New("unexpected list target")
		}
		items, err := list.List(ctx)
		out.Items = items
		return out, err
	}
	key, err := m.Strategy.Target(ref)
	if err != nil {
		return out, err
	}
	if cmd.Previous != nil {
		prev, err := m.Strategy.Target(*cmd.Previous)
		if err != nil || prev != key {
			return out, errors.New("invalid update owner")
		}
	}
	lock := &m.locks[maphash.String(lockSeed, key)%uint64(len(m.locks))]
	if op == protocol.Inspect {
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
	case protocol.Create:
		return m.Strategy.Create(ctx, ref, *cmd.Spec)
	case protocol.Update:
		updater, ok := m.Strategy.(Updater[S])
		if !ok {
			return out, protocol.ErrUnsupported
		}
		return updater.Update(ctx, *cmd.Previous, ref, *cmd.Spec)
	case protocol.Inspect:
		return m.Strategy.Inspect(ctx, ref, cmd.Probe)
	case protocol.Start, protocol.Stop, protocol.Restart, protocol.Remove, protocol.Reload:
		if ref.Launch == "" {
			return out, errors.New("unbound instance mutation")
		}
	default:
		return out, protocol.ErrUnsupported
	}
	switch op {
	case protocol.Start:
		return m.Strategy.Start(ctx, ref)
	case protocol.Restart:
		if err := m.Strategy.Stop(ctx, ref); err != nil {
			return out, err
		}
		return m.Strategy.Start(ctx, ref)
	case protocol.Stop:
		err = m.Strategy.Stop(ctx, ref)
	case protocol.Remove:
		err = m.Strategy.Remove(ctx, ref)
	case protocol.Reload:
		reload, ok := m.Strategy.(Reloader)
		if !ok {
			return out, protocol.ErrUnsupported
		}
		err = reload.Reload(ctx, ref)
	}
	return out, err
}

var lockSeed = maphash.MakeSeed()

// ServeHTTP returns no Docker details or secret-bearing command bodies to callers on failure.
func (m *DeploymentManager[S]) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var cmd protocol.Command[S]
	if err := protocol.Decode(r.Body, &cmd); err != nil {
		http.Error(w, "invalid command", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	result, err := m.Execute(ctx, cmd)
	if err != nil {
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
