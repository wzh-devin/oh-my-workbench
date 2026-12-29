package runtime

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net"
	"net/netip"
	"net/url"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
)

// verifyWeb rechecks immutable files on both admission and recovery, rejecting links in the parent path.
func (n *Manager) verifyWeb(ctx context.Context, s *receipt) error {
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

// prepare validates declared and custom runtime variables before allocating service resources.
func (n *Manager) prepare(ctx context.Context, cmd protocol.AppSpec, saved *receipt, manifest subapp.Manifest, rules policy, image string) error {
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
	fields, err := manifest.ConfigEnv(slices.Sorted(maps.Keys(cmd.Env)))
	if err != nil {
		return err
	}
	var postgres bool
	provided := 0
	for _, decl := range fields {
		if decl.Stage != subapp.StageRuntime {
			continue
		}
		v, ok := cmd.Env[decl.Key]
		if decl.Required && v == "" || strings.ContainsAny(v, "\x00\r\n") || utf8.RuneCountInString(v) > 8192 {
			return errors.New("invalid runtime variable")
		}
		if ok {
			// Literal IPs bypass /etc/hosts. Route PostgreSQL through Traefik while retaining the TLS identity.
			if manifest.DeploymentEgress && decl.Key == subapp.DatabaseURL {
				if u, err := url.Parse(v); err == nil && (u.Scheme == "postgres" || u.Scheme == "postgresql") {
					postgres = true
					host := u.Hostname()
					if ip, err := netip.ParseAddr(host); err == nil {
						vars = append(vars, subapp.DatabaseHostEnv+"="+ip.String())
						host = subapp.DatabaseAlias
					}
					// The client always uses the existing private PostgreSQL listener, even for a custom server port.
					u.Host = net.JoinHostPort(host, strconv.Itoa(subapp.DatabaseListener))
					v = u.String()
				}
			}
			vars = append(vars, decl.Key+"="+v)
			provided++
		}
	}
	if len(cmd.Env) != provided {
		return errors.New("unexpected runtime variable")
	}
	networkEnv, hosts, err := saved.bindEgress(ctx, cmd, manifest, rules, postgres)
	if err != nil {
		return err
	}
	vars = append(vars, networkEnv...)
	saved.Ingress = rules.Ingress
	gateway, err := n.gateway(ctx, saved, rules.Gateway)
	if err != nil {
		return err
	}
	saved.GatewayID = gateway
	return n.prepareNetwork(ctx, saved, c.API, r, vars, hosts)
}

// bindEgress pins the deployment's fixed targets and reserves a separate listener for outbound TCP.
func (saved *receipt) bindEgress(ctx context.Context, cmd protocol.AppSpec, manifest subapp.Manifest, rules policy, postgres bool) ([]string, []string, error) {
	grant := rules.Apps[strconv.FormatInt(saved.AppID, 10)]
	var err error
	var hosts, vars []string
	ports := map[uint16]bool{}
	if cmd.AllowCalls {
		if len(manifest.Uses) == 0 || rules.Ingress == "" {
			return nil, nil, errors.New("undeclared inter-application access")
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
	// Explicit node aliases (including private Docker storage) keep their original pin and membership checks.
	routes := make(map[string]uint16)
	saved.Confirmed = make(map[int]bool)
	for i, target := range cmd.Egress {
		hostname, port, _ := strings.Cut(target, ":")
		pin, fixed := grant.Targets[target]
		var endpoint netip.AddrPort
		if fixed {
			endpoint, err = netip.ParseAddrPort(pin)
			if err != nil || hostname == subapp.ActionHost || !subapp.AllowedDestination(endpoint.Addr()) || strconv.Itoa(int(endpoint.Port())) != port || endpoint.Port() == 0 {
				return nil, nil, protocol.ErrNetworkDenied
			}
			if grant.Network == "" && !manifest.DeploymentEgress || grant.Network != "" && (!docker.FullID.MatchString(grant.Network) || !endpoint.Addr().IsPrivate()) {
				return nil, nil, protocol.ErrNetworkDenied
			}
			if ip, err := netip.ParseAddr(hostname); err == nil && ip != endpoint.Addr() {
				return nil, nil, protocol.ErrNetworkDenied
			}
			saved.Outer = grant.Network
		} else {
			// A fixed-manifest package cannot opt itself into deployment grants.
			if !manifest.DeploymentEgress {
				return nil, nil, protocol.ErrNetworkDenied
			}
			endpoint, err = resolveTarget(ctx, hostname, port)
			if err != nil {
				return nil, nil, err
			}
			saved.Confirmed[i] = true
		}
		if !subapp.BusinessPort(endpoint.Port()) {
			return nil, nil, protocol.ErrNetworkDenied
		}
		listener := endpoint.Port()
		database := i == 0 && postgres
		if database {
			listener = subapp.DatabaseListener
		}
		if database || !manifest.DeploymentEgress {
			if _, err := netip.ParseAddr(hostname); err == nil {
				hostname = subapp.DatabaseAlias
			}
		} else {
			// Traefik shares entry points across launches. A separate slot disambiguates same-port destinations.
			if !slices.Contains(standardListeners, listener) || ports[listener] {
				listener = subapp.FirstEgressSlot + uint16(i)
			}
			routes[target] = listener
		}
		if ports[listener] {
			return nil, nil, protocol.ErrNetworkDenied
		}
		ports[listener] = true
		saved.Access.Targets = append(saved.Access.Targets, endpoint)
		saved.Access.Listeners = append(saved.Access.Listeners, listener)
		if _, err := netip.ParseAddr(hostname); err != nil && !slices.Contains(hosts, hostname) {
			hosts = append(hosts, hostname)
		}
	}
	if manifest.DeploymentEgress {
		// Keep previously configured listeners (including a user's own SOCKS proxy) intact.
		listener := uint16(subapp.ProxyListener)
		for i := 0; ports[listener]; i++ {
			listener = subapp.FirstEgressSlot + uint16(i)
		}
		saved.Access.ProxyPort = listener
	}
	if len(routes) > 0 {
		raw, err := json.Marshal(routes)
		if err != nil {
			return nil, nil, err
		}
		vars = append(vars, subapp.EgressRoutesEnv+"="+string(raw))
	}
	return vars, hosts, nil
}

// standardListeners mirrors the transparent ports in deploy/docker/traefik.sh.
var standardListeners = []uint16{80, 443, 993, 1080, 5432, 6379, 8080, 9000, 13039}

// resolveTarget resolves a confirmed destination once per launch. Only the pinned IPv4 reaches Traefik.
func resolveTarget(ctx context.Context, host, port string) (netip.AddrPort, error) {
	number, err := strconv.ParseUint(port, 10, 16)
	if err != nil {
		return netip.AddrPort{}, protocol.ErrNetworkDenied
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		lookup, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		addresses, err := net.DefaultResolver.LookupNetIP(lookup, "ip4", host)
		if err != nil || len(addresses) == 0 {
			return netip.AddrPort{}, protocol.ErrTargetResolution
		}
		ip = addresses[0].Unmap()
	}
	if !subapp.AllowedDestination(ip) {
		return netip.AddrPort{}, protocol.ErrNetworkDenied
	}
	return netip.AddrPortFrom(ip, uint16(number)), nil
}

// gateway pins the operator-selected Traefik on the trusted ingress and verifies every approved target network.
func (n *Manager) gateway(ctx context.Context, s *receipt, name string) (string, error) {
	if !docker.FullID.MatchString(s.Ingress) || s.Ingress == s.Outer || name == "" {
		return "", errors.New("invalid gateway policy")
	}
	ingress, err := n.Engine.Network(ctx, s.Ingress)
	if err != nil {
		return "", err
	}
	// Never route a deployment grant back to the private workbench control network.
	for _, pool := range ingress.IPAM.Config {
		prefix, err := netip.ParsePrefix(pool.Subnet)
		if err != nil {
			return "", err
		}
		for _, target := range s.Access.Targets {
			if prefix.Contains(target.Addr()) {
				return "", protocol.ErrNetworkDenied
			}
		}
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
		for i, target := range s.Access.Targets {
			if s.Confirmed[i] {
				continue
			}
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

// prepareNetwork reserves independent /29 networks. Static endpoints let Traefik install egress rules before the application starts.
func (n *Manager) prepareNetwork(ctx context.Context, s *receipt, api *subapp.APIComponent, r subapp.Resources, env, hosts []string) error {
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
		ip := protocol.ApplicationPool.Addr().As4()
		ip[2], ip[3] = pick[0], pick[1]&248
		subnet := netip.AddrFrom4(ip)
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
	if port := s.Access.ProxyPort; port != 0 {
		// The launch secret grants only CONNECT and never doubles as an application action token.
		password := fmt.Sprintf("%d.%s", s.DeploymentID, rand.Text())
		s.Access.ProxyDigest = fmt.Sprintf("%x", sha256.Sum256([]byte(password)))
		proxyURL := fmt.Sprintf("socks5h://%d:%s@%s:%d", s.DeploymentID, password, s.Access.Gateway, port)
		env = append(env, subapp.EgressProxyEnv+"="+proxyURL)
		for _, key := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"} {
			if !slices.ContainsFunc(env, func(v string) bool { return strings.HasPrefix(v, key+"=") }) {
				env = append(env, key+"="+proxyURL)
			}
		}
		// An authorized application call must stay on the identity-checked action listener.
		if s.Access.Actions {
			if i := slices.IndexFunc(env, func(v string) bool { return strings.HasPrefix(v, "NO_PROXY=") }); i >= 0 {
				env[i] += "," + subapp.ActionHost
			} else {
				env = append(env, "NO_PROXY="+subapp.ActionHost)
			}
		}
	}
	if err := n.persist(s); err != nil {
		return err
	}
	if err := n.Engine.Connect(ctx, s.Network, s.GatewayID, s.Access.Gateway.String()); err != nil {
		return err
	}
	if len(s.Access.Targets) > 0 || s.Access.ProxyPort != 0 {
		env = append(env, subapp.EgressGatewayEnv+"="+s.Access.Gateway.String())
	}
	service := docker.ContainerSpec{Image: s.Image, Env: env, User: "65534:65534", Labels: labels, Healthcheck: &docker.Healthcheck{Test: []string{"NONE"}},
		HostConfig: docker.HostConfig{NetworkMode: name, ReadonlyRootfs: true, PidsLimit: 128,
			// Keep a bounded tail for this application only. Docker removes it with the container.
			LogConfig: &docker.LogConfig{Type: "local", Config: map[string]string{"max-size": "2m", "max-file": "2"}},
			Memory:    int64(r.MemoryMiB) << 20, MemorySwap: int64(r.MemoryMiB) << 20, NanoCpus: int64(r.CPUMilli) * 1000000,
			Tmpfs: map[string]string{"/tmp": "rw,noexec,nosuid,nodev,size=32m,mode=1777"}},
		NetworkingConfig: &docker.NetworkingConfig{EndpointsConfig: map[string]docker.Endpoint{name: {NetworkID: s.Network, IPAMConfig: &docker.IPAMConfig{IPv4Address: address.String()}}}}}
	for _, host := range hosts {
		service.HostConfig.ExtraHosts = append(service.HostConfig.ExtraHosts, host+":"+s.Access.Gateway.String())
	}
	return n.allocate(ctx, s, "", service)
}
