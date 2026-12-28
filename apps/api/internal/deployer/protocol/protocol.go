// Package protocol defines the private, typed commands shared by the API and deployer.
package protocol

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	strict_json "sigs.k8s.io/json"
)

// ApplicationPool supplies isolated /29 networks and identifies untrusted application peers at the gateway.
var ApplicationPool = netip.MustParsePrefix("10.231.0.0/16")

var ErrTargetResolution = errors.New("无法解析网络目标，请检查主机名和部署节点的 DNS")
var ErrNetworkDenied = errors.New("网络目标无效或无法访问，请核对地址、端口和网络配置")

// Purpose separates installation, workspace and build ownership throughout the runtime.
type Purpose string

const (
	Application Purpose = "application"
	Workspace   Purpose = "workspace"
	Build       Purpose = "build"
)

type Operation string

const (
	Inventory     Operation = "inventory"
	RegisterImage Operation = "register_image"
	DescribeImage Operation = "describe_image"
	RemoveImage   Operation = "remove_image"
	Images        Operation = "images"
	ImagePackages Operation = "image_packages"
	Create        Operation = "create"
	Start         Operation = "start"
	Inspect       Operation = "inspect"
	Logs          Operation = "logs"
	Update        Operation = "update"
	Reload        Operation = "reload"
	Restart       Operation = "restart"
	Stop          Operation = "stop"
	Remove        Operation = "remove"
	List          Operation = "list"
	Execution               = "/v1/executor"
	Sandboxes               = "/v1/sandboxes"
	SkillHomeDir            = "/opt/omw/home"
)

var ErrImage = errors.New("请检查镜像名称、标签和节点架构，确认镜像已在本地。不能重复添加镜像或移除节点预设镜像。")
var ErrUnsupported = errors.New("unsupported deployment operation")

// Binding pins a release to its immutable configuration and installation.
type Binding struct {
	AppID        int64  `json:"appId,string,omitempty"`
	DeploymentID int64  `json:"deploymentId,string,omitempty"`
	ReleaseID    int64  `json:"releaseId,string,omitempty"`
	ConfigID     int64  `json:"configId,string,omitempty"`
	Digest       string `json:"digest,omitempty"`
}

// Ref identifies the owner and the exact generation of an instance.
type Ref struct {
	Binding
	BuildID     string `json:"buildId,omitempty"`
	WorkspaceID string `json:"workspaceId,omitempty"`
	RootKey     string `json:"rootKey,omitempty"`
	Launch      string `json:"launch,omitempty"`
	Container   string `json:"container,omitempty"`
}

type AppSpec struct {
	IdentityJWKS json.RawMessage   `json:"identityJwks"`
	AllowCalls   bool              `json:"allowCalls"`
	Manifest     json.RawMessage   `json:"manifest"`
	WebDigest    string            `json:"webDigest,omitempty"`
	Pin          subapp.ImagePin   `json:"pin"`
	Env          map[string]string `json:"env"`
	Resources    subapp.Resources  `json:"resources"`
	Egress       []string          `json:"egress"`
}

// Environment selects a node-approved tool image and bounded per-instance overrides.
type Environment struct {
	Image     string    `json:"image,omitempty"`
	Env       Variables `json:"env,omitempty"`
	MemoryMiB int       `json:"memoryMiB,omitempty"`
	CPUMilli  int       `json:"cpuMilli,omitempty"`
	Offline   bool      `json:"offline,omitempty"`
}

// WithDefaults normalizes omitted resources before lease comparison and container admission.
func (env Environment) WithDefaults() Environment {
	if env.MemoryMiB == 0 {
		env.MemoryMiB = 1024
	}
	if env.CPUMilli == 0 {
		env.CPUMilli = 1000
	}
	return env
}

var variable = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z_0-9]{0,127}$`)
var ErrEnvironment = errors.New("请检查镜像、资源范围和环境变量，平台内部变量不可覆盖")

// Validate rejects unsupported overrides at both public API and private node boundaries.
func (env Environment) Validate() error {
	if env.MemoryMiB != 0 && (env.MemoryMiB < 64 || env.MemoryMiB > 4096) || env.CPUMilli != 0 && (env.CPUMilli < 100 || env.CPUMilli > 4000) {
		return ErrEnvironment
	}
	return env.Env.Validate()
}

// Variables holds non-secret values for an instance or one command.
type Variables map[string]string

// Validate prevents environment injection across the platform's reserved names.
func (vars Variables) Validate() error {
	if len(vars) > 128 {
		return ErrEnvironment
	}
	for k, v := range vars {
		if !variable.MatchString(k) || k == "WORKSPACE_DIR" || strings.HasPrefix(k, "SANDBOX_") || strings.ContainsAny(v, "\x00\r\n") {
			return ErrEnvironment
		}
	}
	return nil
}

// SandboxSpec grants execution for exactly one workspace lease or isolated build.
type SandboxSpec struct {
	Token       string      `json:"token"`
	Environment Environment `json:"environment"`
}

type Command[S any] struct {
	Purpose   Purpose   `json:"purpose"`
	Operation Operation `json:"operation"`
	Ref       Ref       `json:"ref"`
	Spec      *S        `json:"spec,omitempty"`
	Previous  *Ref      `json:"previous,omitempty"`
	Probe     bool      `json:"probe,omitempty"`
}

// Access binds fixed routes and optional outbound credentials to a single isolated network.
type Access struct {
	Gateway     netip.Addr       `json:"gateway"`
	ProxyDigest string           `json:"proxyDigest,omitempty"`
	ProxyPort   uint16           `json:"proxyPort,omitempty"`
	Targets     []netip.AddrPort `json:"targets,omitempty"`
	// Listeners maps each target to its private gateway port. Older receipts used the destination port.
	Listeners []uint16 `json:"listeners,omitempty"`
	Actions   bool     `json:"actions,omitempty"`
}

// ImageGrant identifies a local image. Edits and removals must match its pinned digest.
type ImageGrant struct {
	Description string `json:"description,omitempty" binding:"max=160"`
	Name        string `json:"name"`
	Digest      string `json:"digest,omitempty"`
}

// RunningInstance is the safe subset of the live Engine state visible to the workbench.
type RunningInstance struct {
	Container string  `json:"container"`
	Purpose   Purpose `json:"purpose"`
	Owner     string  `json:"owner"`
	Image     string  `json:"image"`
	Started   string  `json:"started"`
	MemoryMiB int64   `json:"memoryMiB"`
	CPUMilli  int64   `json:"cpuMilli"`
	Offline   bool    `json:"offline"`
}

type Instance struct {
	Packages         *PackageInventory `json:"packages,omitempty"`
	Logs             *subapp.LogTail   `json:"logs,omitempty"`
	Managed          []ImageGrant      `json:"managed,omitempty"`
	RunningInstances []RunningInstance `json:"instances,omitempty"`
	Images           []string          `json:"images,omitempty"`
	Access           *Access           `json:"access,omitempty"`
	Ref
	Endpoint    string `json:"endpoint,omitempty"`
	TokenDigest string `json:"tokenDigest,omitempty"`
	Ready       bool   `json:"ready"`
	Running     bool   `json:"running"`
	Items       []Ref  `json:"items,omitempty"`
}

// Decode bounds input and rejects duplicate or unknown fields before dispatch.
func Decode(reader io.Reader, into any) error {
	const limit = 4 << 20
	raw, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return err
	}
	if len(raw) > limit {
		return errors.New("deployment document too large")
	}
	issues, err := strict_json.UnmarshalStrict(raw, into)
	if err != nil || len(issues) > 0 {
		return errors.New("invalid deployment document")
	}
	return nil
}

// Client shares local connections across commands of a single resource type.
type Client[S any] struct {
	http    *http.Client
	purpose Purpose
}

// NewClient confines control messages to a private Unix socket without redirects or proxies.
func NewClient[S any](socket string, purpose Purpose) *Client[S] {
	return &Client[S]{purpose: purpose, http: &http.Client{Transport: Transport(socket), CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// Transport keeps both execution streams and lifecycle commands on the same private socket.
func Transport(socket string) *http.Transport {
	return &http.Transport{IdleConnTimeout: 30 * time.Second, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var dial net.Dialer
		return dial.DialContext(ctx, "unix", socket)
	}}
}

// Do requires a reply for the exact request target, including any pinned instance identity.
func (c *Client[S]) Do(ctx context.Context, cmd Command[S]) (Instance, error) {
	var result Instance
	cmd.Purpose = c.purpose
	timeout := 95 * time.Second
	if cmd.Operation == Packages {
		timeout = 10*time.Minute + 5*time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	body, err := json.Marshal(cmd)
	if err != nil {
		return result, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://deployer"+Sandboxes, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return result, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusBadGateway {
		return result, ErrTargetResolution
	}
	if resp.StatusCode == http.StatusForbidden {
		return result, ErrNetworkDenied
	}
	if resp.StatusCode == http.StatusUnprocessableEntity {
		return result, ErrImage
	}
	if resp.StatusCode == http.StatusNotImplemented {
		return result, ErrUnsupported
	}
	if resp.StatusCode != http.StatusOK {
		return result, fmt.Errorf("deployer %s %s: %s", c.purpose, cmd.Operation, resp.Status)
	}
	if err := Decode(resp.Body, &result); err != nil {
		return Instance{}, err
	}
	r := cmd.Ref
	if result.BuildID != r.BuildID || result.Binding != r.Binding || result.WorkspaceID != r.WorkspaceID || result.RootKey != r.RootKey ||
		r.Launch != "" && result.Launch != r.Launch || r.Container != "" && result.Container != r.Container {
		return Instance{}, errors.New("deployment response identity mismatch")
	}
	return result, nil
}
