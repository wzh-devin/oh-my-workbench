// Package appgateway publishes one atomic Traefik file-provider snapshot per routing change.
package appgateway

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

const (
	RouteVersionHeader = "X-Omw-Route-Version"
	ProbeHeader        = "X-Omw-Route-Probe"
	SourceHeader       = "X-Omw-Private-Source"
	TicketHeader       = "X-Omw-Dispatch"
	ControlPort        = "19090"
	AppsPort           = "19091"
	InternalPort       = "19093"
)

// Deployment describes an internal upstream chosen by the control plane, never an address from a manifest.
// Only serving deployments publish a hostname.
type Deployment struct {
	Access       *protocol.Access
	CheckPrivate bool // Only operator-managed services may confirm saved LAN destinations.
	AppID        int64
	DeploymentID int64
	Host         string
	Endpoint     netip.AddrPort
	InstanceID   string
	IdleTimeout  time.Duration
	// Wake sends requests to Go while retaining the old endpoint only to observe its final drain.
	Wake       bool
	Web        bool
	Serving    bool
	HealthPath string
}

// Rotate private bindings at process startup, but preserve them across unrelated file updates.
var bindingSalt = rand.Text()
var instanceID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

// Snapshot contains the exact private bindings that generated a single watched file.
type Snapshot struct {
	Version               string
	proof                 string
	Routes                map[string]Deployment
	Bindings              map[string]Deployment
	outbound              map[string]Deployment
	httpRoutes, tcpRoutes []string
	data                  []byte
}

type object = map[string]any

// Build constructs both sides of the gateway from trusted deployment identities.
// The first pass reaches the Go session handler. Only a single-use dispatch ticket
// can reach an instance on the second, private entry point.
func Build(control string, deployments []Deployment) (*Snapshot, error) {
	s := &Snapshot{Version: rand.Text(), proof: rand.Text(), Routes: map[string]Deployment{}, Bindings: map[string]Deployment{}, outbound: map[string]Deployment{}}
	routers, services, middlewares := object{}, object{}, object{}
	tcpRouters, tcpServices := object{}, object{}
	addService := func(name, addr string) {
		services[name] = object{"loadBalancer": object{"servers": []object{{"url": "http://" + addr}}}}
	}
	addRouter := func(name, entry, rule, service string, chain ...string) {
		// App bridges may only enter via explicit private call grants.
		if entry != "calls" {
			rule += " && !ClientIP(`" + protocol.ApplicationPool.String() + "`)"
		}
		routers[name] = object{"entryPoints": []string{entry}, "rule": rule, "service": service, "middlewares": append([]string{}, chain...)}
		s.httpRoutes = append(s.httpRoutes, name)
	}
	addService("platform", net.JoinHostPort(control, "11990"))
	addService("calls", net.JoinHostPort(control, strconv.Itoa(domain.ActionPort)))
	// The management API is reachable only through this random, per-snapshot rule.
	addRouter("proof", "internal", fmt.Sprintf("Host(`proof.invalid`) && Header(`%s`, `%s`)", ProbeHeader, s.proof), "api@internal")
	middlewares["clean"] = object{"headers": object{"customResponseHeaders": object{"Set-Cookie": ""}}}
	ids := map[int64]bool{}
	sources := map[netip.Addr]bool{}
	for _, d := range deployments {
		if d.AppID <= 0 || d.DeploymentID <= 0 || ids[d.DeploymentID] || (!d.Web && !d.Wake && !d.Endpoint.IsValid()) || d.Wake && (!d.Serving || d.Web) || (!d.Endpoint.IsValid() && (d.InstanceID != "" || d.Access != nil)) {
			return nil, fmt.Errorf("invalid deployment %d", d.DeploymentID)
		}
		ids[d.DeploymentID] = true
		name := "app-" + strconv.FormatInt(d.DeploymentID, 10)
		if d.Endpoint.IsValid() {
			ip := d.Endpoint.Addr()
			if !ip.Is4() || !ip.IsPrivate() || d.Endpoint.Port() == 0 || !instanceID.MatchString(d.InstanceID) || sources[ip] {
				return nil, errors.New("invalid or duplicate private instance")
			}
			sources[ip] = true
			// ClientIP is the TCP peer on an isolated per-launch bridge, never a forwarded header.
			if access := d.Access; access != nil {
				if !access.Gateway.Is4() || !access.Gateway.IsPrivate() || access.Gateway == ip {
					return nil, errors.New("invalid egress binding")
				}
				if len(access.Listeners) > 0 && len(access.Listeners) != len(access.Targets) {
					return nil, errors.New("invalid egress listeners")
				}
				for index, target := range access.Targets {
					listener := target.Port()
					if len(access.Listeners) > 0 {
						listener = access.Listeners[index]
					}
					if listener == 0 {
						return nil, errors.New("invalid egress listener")
					}
					port := strconv.Itoa(int(listener))
					out := name + "-out-" + port
					if !domain.AllowedDestination(target.Addr()) || !domain.BusinessPort(target.Port()) || tcpRouters[out] != nil {
						return nil, errors.New("invalid egress grant")
					}
					tcpServices[out] = object{"loadBalancer": object{"servers": []object{{"address": target.String()}}}}
					tcpRouters[out] = object{"entryPoints": []string{"out-" + port}, "rule": "ClientIP(`" + ip.String() + "`)", "service": out}
					s.tcpRoutes = append(s.tcpRoutes, out)
				}
				if access.ProxyPort != 0 {
					port := strconv.Itoa(int(access.ProxyPort))
					if access.ProxyDigest == "" || tcpRouters[name+"-out-"+port] != nil {
						return nil, errors.New("invalid outbound proxy binding")
					}
					key := name + "-proxy"
					s.outbound[strconv.FormatInt(d.DeploymentID, 10)] = d
					tcpServices[key] = object{"loadBalancer": object{"servers": []object{{"address": net.JoinHostPort(control, strconv.Itoa(domain.ProxyControlPort))}}}}
					tcpRouters[key] = object{"entryPoints": []string{"out-" + port}, "rule": "ClientIP(`" + ip.String() + "`)", "service": key}
					s.tcpRoutes = append(s.tcpRoutes, key)
				}
				if access.Actions {
					key := name + "-calls"
					middlewares[key] = object{"headers": object{"customRequestHeaders": object{SourceHeader: ip.String()}}}
					addRouter(key, "calls", "ClientIP(`"+ip.String()+"`) && Path(`"+domain.ActionPath+"`)", "calls", key)
				}
			}
		}
		if !d.Serving {
			continue
		}
		host := d.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		if host == "" || strings.Trim(host, "abcdefghijklmnopqrstuvwxyz0123456789.-") != "" || s.Routes[host].AppID != 0 {
			return nil, errors.New("invalid or duplicate application hostname")
		}
		s.Routes[host] = d
		rule := "Host(`" + host + "`)"
		headers := object{domain.WebDeploymentHeader: "", domain.WakeDeploymentHeader: "", domain.IdentityHeader: "", "X-Omw-User-Id": "", "X-Omw-User-Name": "", TicketHeader: "", domain.ActionTicketHeader: ""}
		pin := domain.WebDeploymentHeader
		if d.Wake {
			pin = domain.WakeDeploymentHeader
		}
		headers[pin] = strconv.FormatInt(d.DeploymentID, 10)
		middlewares[name] = object{"headers": object{"customRequestHeaders": headers, "customResponseHeaders": object{RouteVersionHeader: s.Version}}}
		addRouter(name, "apps", rule, "platform", name)
		if d.Wake || !d.Endpoint.IsValid() {
			continue
		}
		binding := fmt.Appendf(nil, "%s/%d/%d/%s/%s/%s", bindingSalt, d.AppID, d.DeploymentID, d.InstanceID, d.Host, d.Endpoint)
		key := fmt.Sprintf("%x", sha256.Sum256(binding))
		s.Bindings[key] = d
		addService(name, d.Endpoint.String())
		middlewares[name+"-auth"] = object{"forwardAuth": object{
			"address":                  "http://" + net.JoinHostPort(control, ControlPort) + "/check/" + key,
			"authRequestHeaders":       []string{TicketHeader, domain.ActionTicketHeader, ProbeHeader},
			"authResponseHeadersRegex": "(?i)^X-Omw-.*$",
		}}
		addRouter(name+"-direct", "internal", rule, name, name+"-auth", "clean")
	}
	// Traefik treats an empty TCP routers map as an invalid standalone element.
	config := object{"http": object{"routers": routers, "services": services, "middlewares": middlewares}}
	if len(tcpRouters) > 0 {
		config["tcp"] = object{"routers": tcpRouters, "services": tcpServices}
	}
	data, err := json.Marshal(config)
	s.data = data
	return s, err
}

// Write atomically replaces the only dynamic file. Traefik watches its parent directory.
func (s *Snapshot) Write(dir string) error {
	f, err := os.CreateTemp(dir, ".pending-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(s.data); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = os.Rename(f.Name(), filepath.Join(dir, "apps.yml")); err != nil {
		return err
	}
	folder, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer folder.Close()
	return folder.Sync()
}

// Verify checks the private API for this version, including withdrawals and TCP listeners.
// A successful HTTP probe by itself cannot confirm a database listener.
func (s *Snapshot) Verify(ctx context.Context, listener string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+listener+"/api/rawdata", nil)
	if err != nil {
		return err
	}
	req.Host = "proof.invalid"
	req.Header.Set(ProbeHeader, s.proof)
	client := http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("route snapshot pending (%d)", res.StatusCode)
	}
	type status struct{ Status string }
	var raw struct {
		Routers    map[string]status
		TCPRouters map[string]status
	}
	if err = json.NewDecoder(res.Body).Decode(&raw); err != nil {
		return err
	}
	for _, kind := range []struct {
		want []string
		have map[string]status
	}{{s.httpRoutes, raw.Routers}, {s.tcpRoutes, raw.TCPRouters}} {
		for _, key := range kind.want {
			if kind.have[key+"@file"].Status != "enabled" {
				return fmt.Errorf("gateway route %s unavailable", key)
			}
			delete(kind.have, key+"@file")
		}
		for key := range kind.have {
			if strings.HasSuffix(key, "@file") {
				return fmt.Errorf("stale route %s", key)
			}
		}
	}
	return nil
}
