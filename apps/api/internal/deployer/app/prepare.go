package app

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
)

// verifyWeb rechecks immutable files on both admission and recovery, rejecting links in the parent path.
func (n *AppDeployer) verifyWeb(ctx context.Context, s *receipt) error {
	releaseRoot := n.ReleaseRoot
	if releaseRoot == "" {
		releaseRoot = filepath.Join(n.Root, "releases")
	}
	root := filepath.Join(releaseRoot, fmt.Sprint(s.AppID), s.Digest, s.Components.Web.Root)
	resolved, err := filepath.EvalSymlinks(root)
	if err != nil || resolved != root {
		return errors.New("invalid web root")
	}
	return appruntime.VerifyWeb(ctx, root, *s.Components, s.WebDigest)
}

// prepare builds the launch environment and allocates resources after policy admission.
func (n *AppDeployer) prepare(ctx context.Context, cmd protocol.AppSpec, saved *receipt, manifest subapp.Manifest, rules policy, image string) error {
	c := manifest.Components
	if c.Web != nil {
		saved.Components, saved.WebDigest = c, cmd.WebDigest
		if err := n.verifyWeb(ctx, saved); err != nil {
			return err
		}
	} else if cmd.WebDigest != "" {
		return errors.New("unexpected static digest")
	}
	var err error
	// Docker image VOLUME instructions would introduce writable persistent mounts outside the plan.
	saved.Image, err = n.Engine.Image(ctx, image, cmd.Pin.Platform)
	if err != nil {
		return err
	}

	r := cmd.Resources
	if r.MemoryMiB < 64 || r.MemoryMiB > 4096 || r.CPUMilli < 100 || r.CPUMilli > 4000 || r.IdleMinutes < 0 || r.IdleMinutes > 1440 {
		return errors.New("invalid resource grant")
	}
	// An isolated service must verify its audience and signature without network access to the control plane.
	var keys bytes.Buffer
	if err := json.Compact(&keys, cmd.IdentityJWKS); err != nil {
		return fmt.Errorf("invalid identity keys: %w", err)
	}
	vars := []string{
		fmt.Sprintf("%s=%d", subapp.InstallationIDEnv, saved.AppID),
		fmt.Sprintf("%s=%d", subapp.DeploymentIDEnv, saved.DeploymentID),
		subapp.IdentityKeysEnv + "=" + keys.String(),
		fmt.Sprintf("PORT=%d", c.API.Port),
	}
	if err := manifest.ValidateEgress(cmd.Env[subapp.DatabaseURL], cmd.Egress); err != nil {
		return protocol.ErrNetworkDenied
	}
	provided := 0
	for _, decl := range manifest.Env {
		if decl.Stage != subapp.StageRuntime {
			continue
		}
		v, ok := cmd.Env[decl.Key]
		if decl.Required && v == "" || strings.ContainsAny(v, "\x00\r\n") {
			return errors.New("invalid runtime variable")
		}
		if ok {
			// Literal IPs bypass /etc/hosts. Route PostgreSQL through Envoy while retaining the TLS identity.
			if manifest.DeploymentEgress && decl.Key == subapp.DatabaseURL {
				if u, err := url.Parse(v); err == nil && (u.Scheme == "postgres" || u.Scheme == "postgresql") {
					if ip, err := netip.ParseAddr(u.Hostname()); err == nil {
						vars = append(vars, subapp.DatabaseHostEnv+"="+ip.String())
						port := u.Port()
						u.Host = subapp.DatabaseAlias
						if port != "" {
							u.Host += ":" + port
						}
						v = u.String()
					}
				}
			}
			vars = append(vars, decl.Key+"="+v)
			provided++
		}
	}
	if len(cmd.Env) != provided {
		return errors.New("unexpected runtime variable")
	}
	grant := rules.Apps[strconv.FormatInt(saved.AppID, 10)]
	var hosts []string
	ports := map[uint16]bool{}
	if cmd.AllowCalls {
		if len(manifest.Uses) == 0 || rules.Ingress == "" {
			return errors.New("undeclared inter-application access")
		}
		// The token exists only in this launch's environment. The controller compares its digest on every call.
		token := fmt.Sprintf("%d.%s", saved.AppID, rand.Text())
		saved.TokenDigest = fmt.Sprintf("%x", sha256.Sum256([]byte(token)))
		vars = append(vars, subapp.DeploymentTokenEnv+"="+token,
			fmt.Sprintf("%s=http://%s:%d%s", subapp.ActionURLEnv, subapp.ActionHost, subapp.ActionPort, subapp.ActionPath))
		ports[subapp.ActionPort] = true
		hosts = append(hosts, subapp.ActionHost)
		saved.Access.Actions = true
	}
	// Only the new deployment-scoped contract can use operator-pinned off-bridge targets.
	if len(cmd.Egress) > 0 && grant.Network != "" && !docker.FullID.MatchString(grant.Network) {
		return protocol.ErrNetworkDenied
	}
	for _, host := range cmd.Egress {
		endpoint, err := netip.ParseAddrPort(grant.Targets[host])
		hostname, port, _ := strings.Cut(host, ":")
		if err != nil || hostname == subapp.ActionHost || !subapp.AllowedDestination(endpoint.Addr()) || strconv.Itoa(int(endpoint.Port())) != port || endpoint.Port() == 0 || ports[endpoint.Port()] {
			return protocol.ErrNetworkDenied
		}
		if grant.Network == "" && !manifest.DeploymentEgress || grant.Network != "" && !endpoint.Addr().IsPrivate() {
			return protocol.ErrNetworkDenied
		}
		// DNS names are resolved by the operator's exact pin. Envoy never resolves them a second time.
		if ip, err := netip.ParseAddr(hostname); err == nil {
			if ip != endpoint.Addr() {
				return protocol.ErrNetworkDenied
			}
			hostname = subapp.DatabaseAlias
		}
		saved.Outer = grant.Network
		ports[endpoint.Port()] = true
		saved.Access.Targets = append(saved.Access.Targets, endpoint)
		hosts = append(hosts, hostname)
	}
	saved.Ingress = rules.Ingress
	gateway, err := n.gateway(ctx, saved, rules.Gateway)
	if err != nil {
		return err
	}
	saved.GatewayID = gateway
	return n.allocate(ctx, saved, c.API, r, vars, hosts)
}

// gateway pins the operator-selected Envoy on the trusted ingress and verifies every approved target network.
func (n *AppDeployer) gateway(ctx context.Context, s *receipt, name string) (string, error) {
	if !docker.FullID.MatchString(s.Ingress) || s.Ingress == s.Outer || name == "" {
		return "", errors.New("invalid gateway policy")
	}
	ingress, err := n.Engine.Network(ctx, s.Ingress)
	if err != nil {
		return "", err
	}
	var id string
	for key, member := range ingress.Containers {
		if member.Name == name {
			id = key
		}
	}
	if !ingress.Internal || !docker.FullID.MatchString(id) {
		return "", errors.New("gateway not attached to private ingress")
	}
	if s.Outer != "" {
		outer, err := n.Engine.Network(ctx, s.Outer)
		if err != nil {
			return "", err
		}
		if _, ok := outer.Containers[id]; !ok || !outer.Internal {
			return "", protocol.ErrNetworkDenied
		}
		for _, target := range s.Access.Targets {
			found := false
			for member, peer := range outer.Containers {
				prefix, err := netip.ParsePrefix(peer.IPv4Address)
				if err == nil && member != id && prefix.Addr() == target.Addr() {
					found = true
					break
				}
			}
			if !found {
				return "", protocol.ErrNetworkDenied
			}
		}
	}
	return id, nil
}

// allocate reserves independent /29 networks. Static endpoints let Envoy install egress rules before the application starts.
func (n *AppDeployer) allocate(ctx context.Context, s *receipt, api *subapp.APIComponent, r subapp.Resources, env, hosts []string) error {
	if err := n.persist(s); err != nil {
		return err
	}
	labels := map[string]string{label: s.Launch}
	name := "omw-" + s.Launch
	var err error
	var address netip.Addr
	for attempt := 0; attempt < 12; attempt++ {
		var pick [2]byte
		rand.Read(pick[:])
		subnet := netip.AddrFrom4([4]byte{10, 231, pick[0], pick[1] & 248})
		s.Network, err = n.Engine.CreateNetwork(ctx, name, netip.PrefixFrom(subnet, 29).String(), labels, map[string]string{isolated: "isolated"})
		if err == nil {
			s.Access.Gateway = subnet.Next().Next()
			address = s.Access.Gateway.Next()
			break
		}
		if !errors.Is(err, docker.ErrPoolOverlap) {
			return err
		}
	}
	if err != nil {
		return err
	}
	s.Endpoint = netip.AddrPortFrom(address, uint16(api.Port)).String()
	if err := n.persist(s); err != nil {
		return err
	}
	if err := n.Engine.Connect(ctx, s.Network, s.GatewayID, s.Access.Gateway.String()); err != nil {
		return err
	}
	service := docker.ContainerSpec{Image: s.Image, Env: env, User: "65534:65534", Labels: labels, Healthcheck: &docker.Healthcheck{Test: []string{"NONE"}},
		HostConfig: docker.HostConfig{NetworkMode: name, ReadonlyRootfs: true, PidsLimit: 128, CapDrop: []string{"ALL"}, SecurityOpt: []string{"no-new-privileges"}, LogConfig: &docker.LogConfig{Type: "none"},
			Memory: int64(r.MemoryMiB) << 20, MemorySwap: int64(r.MemoryMiB) << 20, NanoCpus: int64(r.CPUMilli) * 1000000,
			Tmpfs: map[string]string{"/tmp": "rw,noexec,nosuid,nodev,size=32m,mode=1777"}},
		NetworkingConfig: &docker.NetworkingConfig{EndpointsConfig: map[string]docker.Endpoint{name: {NetworkID: s.Network, IPAMConfig: &docker.IPAMConfig{IPv4Address: address.String()}}}}}
	for _, host := range hosts {
		service.HostConfig.ExtraHosts = append(service.HostConfig.ExtraHosts, host+":"+s.Access.Gateway.String())
	}
	s.Container, err = n.Engine.CreateContainer(ctx, "", service)
	if err != nil {
		return err
	}
	return n.persist(s)
}
