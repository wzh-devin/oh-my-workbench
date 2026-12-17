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
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	strict_json "sigs.k8s.io/json"
)

var ErrNetworkDenied = errors.New("节点策略未批准该网络目标，请核对安装编号、地址和端口")

type Operation string

const (
	Create       Operation = "create"
	Start        Operation = "start"
	Inspect      Operation = "inspect"
	Update       Operation = "update"
	Reload       Operation = "reload"
	Restart      Operation = "restart"
	Stop         Operation = "stop"
	Remove       Operation = "remove"
	List         Operation = "list"
	Applications           = "/v1/apps"
	Sandboxes              = "/v1/sandboxes"
	SkillHomeDir           = "/opt/omw/home"
)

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

// SandboxSpec cannot select a host path, image or Docker options.
type SandboxSpec struct {
	Token string `json:"token"`
}

type Command[S any] struct {
	Operation Operation `json:"operation"`
	Ref       Ref       `json:"ref"`
	Spec      *S        `json:"spec,omitempty"`
	Previous  *Ref      `json:"previous,omitempty"`
	Probe     bool      `json:"probe,omitempty"`
}

// Access contains only approved, pinned TCP endpoints for a single isolated network.
type Access struct {
	Gateway netip.Addr       `json:"gateway"`
	Targets []netip.AddrPort `json:"targets,omitempty"`
	Actions bool             `json:"actions,omitempty"`
}

type Instance struct {
	Access *Access `json:"access,omitempty"`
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
	http *http.Client
	path string
}

// NewClient confines control messages to a private Unix socket without redirects or proxies.
func NewClient[S any](socket, path string) *Client[S] {
	transport := &http.Transport{IdleConnTimeout: 30 * time.Second, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var dial net.Dialer
		return dial.DialContext(ctx, "unix", socket)
	}}
	return &Client[S]{path: path, http: &http.Client{Transport: transport, Timeout: 95 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// Do requires a reply for the exact request target, including any pinned instance identity.
func (c *Client[S]) Do(ctx context.Context, cmd Command[S]) (Instance, error) {
	var result Instance
	body, err := json.Marshal(cmd)
	if err != nil {
		return result, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://deployer"+c.path, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return result, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusForbidden {
		return result, ErrNetworkDenied
	}
	if resp.StatusCode == http.StatusNotImplemented {
		return result, ErrUnsupported
	}
	if resp.StatusCode != http.StatusOK {
		return result, fmt.Errorf("deployer %s %s: %s", c.path, cmd.Operation, resp.Status)
	}
	if err := Decode(resp.Body, &result); err != nil {
		return Instance{}, err
	}
	r := cmd.Ref
	if result.Binding != r.Binding || result.WorkspaceID != r.WorkspaceID || result.RootKey != r.RootKey ||
		r.Launch != "" && result.Launch != r.Launch || r.Container != "" && result.Container != r.Container {
		return Instance{}, errors.New("deployment response identity mismatch")
	}
	return result, nil
}
