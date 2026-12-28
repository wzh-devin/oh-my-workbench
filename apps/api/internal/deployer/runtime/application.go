package runtime

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
)

const (
	label    = "org.omw.launch"
	isolated = "com.docker.network.bridge.gateway_mode_ipv4"
)

// policy is installed by the operator separately from manifests and user configuration.
type policy struct {
	Ingress      string   `json:"ingress"`
	Repositories []string `json:"repositories"`
	Gateway      string   `json:"gateway"`
	Apps         map[string]struct {
		Network string            `json:"network"`
		Targets map[string]string `json:"targets"`
	} `json:"apps"`
}

type receipt struct {
	TokenDigest string
	protocol.Ref
	Ingress    string
	Endpoint   string
	Components *subapp.Components `json:"web,omitempty"`
	WebDigest  string             `json:"webDigest,omitempty"`
	SpecHash   string
	Access     protocol.Access
	GatewayID  string
	Network    string
	Outer      string
	// Confirmed targets are pinned by the deployment itself. Existing node-managed aliases still require their original policy.
	Confirmed map[int]bool `json:"confirmed,omitempty"`
	Image     string
	Ready     bool
}

// persist checkpoints immutable IDs before permitting the next external side effect.
func (n *Manager) persist(saved *receipt) error {
	return n.writeState(fmt.Sprintf("%d.json", saved.DeploymentID), saved)
}

// writeState publishes a complete private node record with atomic rename and directory sync.
func (n *Manager) writeState(name string, value any) error {
	raw, err := json.Marshal(value)
	if err != nil {
		return err
	}
	target := filepath.Join(n.Root, name)
	parent := filepath.Dir(target)
	f, err := os.CreateTemp(parent, ".pending-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(raw)
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil {
		return errors.Join(err, closeErr)
	}
	if err := os.Rename(f.Name(), target); err != nil {
		return err
	}
	dir, err := os.Open(parent)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

// load resolves the deployment receipt and rejects delayed commands from a previous launch.
func (n *Manager) load(ref protocol.Ref) (*receipt, error) {
	raw, err := os.ReadFile(filepath.Join(n.Root, fmt.Sprintf("%d.json", ref.DeploymentID)))
	if err != nil {
		return nil, err
	}
	var s receipt
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, err
	}
	if s.Binding != ref.Binding || s.Launch == "" || ref.Launch != "" && ref.Launch != s.Launch || ref.Container != "" && ref.Container != s.Container {
		return nil, errors.New("application instance mismatch")
	}
	return &s, nil
}

// createApplication returns the same candidate for an identical retry, even after the worker restarts.
func (n *Manager) createApplication(ctx context.Context, ref protocol.Ref, spec protocol.AppSpec) (protocol.Instance, error) {
	var result protocol.Instance
	if ref.Launch != "" || ref.Container != "" {
		return result, errors.New("create requires an unbound target")
	}
	// Recovery rechecks the image repository and any node-managed aliases.
	// Deployment grants are already bound to the immutable spec and instance receipt.
	file, err := os.Open(filepath.Join(n.Root, "policy.json"))
	if err != nil {
		return result, err
	}
	defer file.Close()
	var rules policy
	if err := protocol.Decode(file, &rules); err != nil {
		return result, err
	}
	manifest, err := subapp.ParseManifest(spec.Manifest)
	if err != nil {
		return result, err
	}
	canonical, err := json.Marshal(manifest)
	if err != nil {
		return result, err
	}
	if subapp.ComponentDigest(canonical, spec.WebDigest, spec.Pin) != ref.Digest || manifest.Components.API == nil {
		return result, errors.New("invalid service release")
	}
	image, err := (appruntime.Registry{Repositories: rules.Repositories}).PinnedReference(manifest.Components.API.Image, spec.Pin)
	if err != nil {
		return result, err
	}
	raw, err := json.Marshal(spec)
	if err != nil {
		return result, err
	}
	hash := fmt.Sprintf("%x", sha256.Sum256(raw))
	saved, err := n.load(ref)
	if errors.Is(err, os.ErrNotExist) {
		saved = &receipt{Ref: ref, SpecHash: hash}
		saved.Launch = rand.Text()
		if err := n.prepare(ctx, spec, saved, manifest, rules, image); err != nil {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			return result, errors.Join(err, n.remove(cleanup, saved.Ref))
		}
	} else if err != nil {
		return result, err
	} else if saved.SpecHash != hash {
		return result, errors.New("deployment inputs changed")
	} else {
		grant := rules.Apps[strconv.FormatInt(ref.AppID, 10)]
		if rules.Ingress != saved.Ingress || len(saved.Access.Targets) != len(spec.Egress) {
			return result, errors.New("application network policy changed")
		}
		for i, host := range spec.Egress {
			// The spec hash binds the hostname and port. Do not re-resolve DNS for a running instance.
			if saved.Confirmed[i] {
				if !manifest.DeploymentEgress || !subapp.AllowedDestination(saved.Access.Targets[i].Addr()) {
					return result, protocol.ErrNetworkDenied
				}
				continue
			}
			if saved.Outer != grant.Network || saved.Access.Targets[i].String() != grant.Targets[host] {
				return result, errors.New("application destination changed")
			}
		}
		// Compose may have replaced Traefik while the application stayed up.
		gateway, err := n.gateway(ctx, saved, rules.Gateway)
		if err != nil {
			return result, err
		}
		if gateway != saved.GatewayID {
			net, err := n.Engine.Network(ctx, saved.Network)
			if err != nil {
				return result, err
			}
			if net.Labels[label] != saved.Launch || !net.Internal || net.Options[isolated] != "isolated" {
				return result, errors.New("gateway network mismatch")
			}
			for member := range net.Containers {
				if member != gateway && member != saved.Container {
					return result, errors.New("unexpected network member")
				}
			}
			if _, ok := net.Containers[gateway]; !ok {
				if err := n.Engine.Connect(ctx, saved.Network, gateway, saved.Access.Gateway.String()); err != nil {
					return result, err
				}
			}
			saved.GatewayID = gateway
			if err := n.persist(saved); err != nil {
				return result, err
			}
		}
	}
	if saved.Container == "" {
		return result, errors.New("incomplete application candidate")
	}
	return n.inspect(ctx, saved.Ref, false)
}

// inspectApplication verifies the private bridge and gateway before reporting readiness.
func (n *Manager) inspectApplication(ctx context.Context, s *receipt, c docker.Container, probe bool) (protocol.Instance, error) {
	out := protocol.Instance{Ref: s.Ref}
	net, err := n.Engine.Network(ctx, s.Network)
	if err != nil {
		return out, err
	}
	gw, ok := net.Containers[s.GatewayID]
	ip, parseErr := netip.ParsePrefix(gw.IPv4Address)
	if !ok || parseErr != nil || ip.Addr() != s.Access.Gateway || !net.Internal || net.Labels[label] != s.Launch || net.Options[isolated] != "isolated" {
		return out, errors.New("gateway attachment mismatch")
	}
	for id := range net.Containers {
		if id != s.GatewayID && id != s.Container {
			return out, errors.New("unexpected private network member")
		}
	}
	if c.State.Running {
		ep, err := netip.ParseAddrPort(s.Endpoint)
		actual := c.NetworkSettings.Networks[net.Name]
		if err != nil || len(c.NetworkSettings.Networks) != 1 || actual.NetworkID != s.Network || actual.IPAddress != ep.Addr().String() {
			return out, errors.New("service attachment mismatch")
		}
	}
	if probe && s.Components != nil {
		if err := n.verifyWeb(ctx, s); err != nil {
			return out, err
		}
	}
	out.Endpoint = s.Endpoint
	out.TokenDigest = s.TokenDigest
	out.Access = &s.Access
	out.Running = c.State.Running
	out.Ready = s.Ready && out.Running
	return out, nil
}

// releaseNetwork deletes only the deployment's private bridge, never the shared gateway.
func (n *Manager) releaseNetwork(ctx context.Context, s *receipt) error {
	if s.Network == "" {
		nets, err := n.Engine.Networks(ctx, label+"="+s.Launch)
		if err != nil {
			return err
		}
		if len(nets) > 0 {
			return errors.New("unconfirmed network allocation")
		}
	} else {
		net, err := n.Engine.Network(ctx, s.Network)
		if err != nil && !errors.Is(err, docker.ErrNotFound) {
			return err
		}
		if err == nil {
			if net.Labels[label] != s.Launch || !net.Internal || net.Options[isolated] != "isolated" {
				return errors.New("network ownership mismatch")
			}
			for id := range net.Containers {
				if id != s.GatewayID {
					return errors.New("foreign network member")
				}
			}
			if _, ok := net.Containers[s.GatewayID]; ok {
				if err := n.Engine.Disconnect(ctx, s.Network, s.GatewayID); err != nil {
					return err
				}
			}
			if err := n.Engine.RemoveNetwork(ctx, s.Network); err != nil {
				return err
			}
		}
	}
	return os.Remove(filepath.Join(n.Root, fmt.Sprintf("%d.json", s.DeploymentID)))
}
