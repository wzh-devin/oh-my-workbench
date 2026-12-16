// Package appruntime runs sub-app server containers through the restricted docker-socket-proxy.
// It only speaks the Docker API; which deployment runs when, and with what configuration, is the sub-app service's call.
package appruntime

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ContainerPort is where every app server listens inside its container.
const ContainerPort = 8000

const (
	managedBy        = "oh-my-workbench-subapp"
	labelLaunch      = "omw.sub_app_launch_id"
	labelManagedBy   = "omw.managed_by"
	labelAppID       = "omw.sub_app_id"
	labelDeployment  = "omw.sub_app_deployment_id"
	containerPidsMax = int64(128)
)

// ErrDocker wraps failures of the Docker API.
var ErrDocker = errors.New("appruntime: docker request failed")

// Config configures the driver.
type Config struct {
	// ProxyURL is the docker-socket-proxy address, e.g. http://docker-socket-proxy:2375.
	ProxyURL string
	// Network is the Docker network app containers join; the API must reach them on it unless PublishLoopback is set.
	Network string
	// Image is the pre-pulled runtime image; the platform never pulls images at run time.
	Image string
	// HostRoot is SUB_APP_ROOT as the Docker daemon sees it; containers bind its subdirectories.
	HostRoot string
	// PublishLoopback maps the app port to a random 127.0.0.1 port, for an API running on the Docker host itself.
	PublishLoopback bool
	// User is the uid:gid containers run as, so they can write the data directories the API created.
	User string
}

// Spec describes one container for one deployment. Paths are relative to HostRoot.
type Spec struct {
	AppID        int64
	DeploymentID int64
	LaunchID     string
	Name         string
	ReleasePath  string
	DataPath     string
	CachePath    string
	Cmd          []string
	Env          []string
	MemoryMiB    int
	CPUMilli     int
}

// Container is a running app container.
type Container struct {
	ID           string
	AppID        int64
	DeploymentID int64
	LaunchID     string
	BaseURL      string
	Created      time.Time
}

// LogLine is one line of container output.
type LogLine struct {
	Time   time.Time
	Stream string
	Text   string
}

// Driver talks to the Docker API.
type Driver struct {
	cfg    Config
	client *http.Client
}

// New requires a fixed daemon endpoint. Docker commands and their payloads must never follow redirects.
func New(cfg Config) (*Driver, error) {
	cfg.ProxyURL = strings.TrimRight(strings.TrimSpace(cfg.ProxyURL), "/")
	if cfg.ProxyURL == "" || cfg.Network == "" || cfg.Image == "" || cfg.User == "" || !path.IsAbs(cfg.HostRoot) {
		return nil, errors.New("appruntime: ProxyURL, Network, Image, User and an absolute HostRoot are required")
	}
	endpoint, err := url.Parse(cfg.ProxyURL)
	if err != nil || (endpoint.Scheme != "http" && endpoint.Scheme != "https") || endpoint.Host == "" || endpoint.User != nil || endpoint.RawQuery != "" || endpoint.Fragment != "" {
		return nil, errors.New("appruntime: invalid Docker proxy endpoint")
	}
	return &Driver{cfg: cfg, client: &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}, nil
}

// Image returns the runtime image, shown in deployment details.
func (d *Driver) Image() string { return d.cfg.Image }

// Start starts a legacy Deno container without replacing a live writer or a foreign name collision.
func (d *Driver) Start(ctx context.Context, spec Spec) (Container, error) {
	uid, _, _ := strings.Cut(d.cfg.User, ":")
	if id, err := strconv.ParseUint(uid, 10, 32); err != nil || id == 0 {
		return Container{}, fmt.Errorf("%w: Deno 容器需要非 root 的数字 UID", ErrDocker)
	}
	root := strings.TrimRight(d.cfg.HostRoot, "/")
	pids := containerPidsMax
	initProcess := true
	port := fmt.Sprintf("%d/tcp", ContainerPort)
	host := map[string]any{
		"Init": &initProcess,
		// The release is mounted read-only; the data and module cache directories are the only writable places.
		"Binds": []string{
			root + "/" + spec.ReleasePath + ":/app:ro",
			root + "/" + spec.CachePath + ":/deno-dir:rw",
		},
		"ReadonlyRootfs": true,
		"Tmpfs":          map[string]string{"/tmp": "rw,noexec,nosuid,size=64m"},
		"NetworkMode":    d.cfg.Network,
		"Memory":         int64(spec.MemoryMiB) << 20,
		"NanoCpus":       int64(spec.CPUMilli) * 1_000_000,
		"PidsLimit":      &pids,
		"CapDrop":        []string{"ALL"},
		"SecurityOpt":    []string{"no-new-privileges:true"},
		"RestartPolicy":  map[string]string{"Name": "no"},
	}
	if spec.DataPath != "" {
		host["Binds"] = append(host["Binds"].([]string), root+"/"+spec.DataPath+":/data:rw")
	}
	body := map[string]any{
		"Image":      d.cfg.Image,
		"User":       d.cfg.User,
		"Entrypoint": []string{"deno"},
		"Cmd":        spec.Cmd,
		"Env":        spec.Env,
		"WorkingDir": "/app",
		"Labels": map[string]string{
			labelManagedBy:  managedBy,
			labelLaunch:     spec.LaunchID,
			labelAppID:      strconv.FormatInt(spec.AppID, 10),
			labelDeployment: strconv.FormatInt(spec.DeploymentID, 10),
		},
		"ExposedPorts": map[string]any{port: struct{}{}},
		"HostConfig":   host,
	}
	if d.cfg.PublishLoopback {
		host["PortBindings"] = map[string]any{port: []map[string]string{{"HostIp": "127.0.0.1", "HostPort": ""}}}
	}
	// The name is not proof of ownership. Only remove an exited instance of the same deployment,
	// using its immutable ID and no force flag so a concurrent restart wins the race.
	filters, err := json.Marshal(map[string][]string{
		"name":   {"^/" + regexp.QuoteMeta(spec.Name) + "$"},
		"label":  {labelManagedBy + "=" + managedBy, labelAppID + "=" + strconv.FormatInt(spec.AppID, 10), labelDeployment + "=" + strconv.FormatInt(spec.DeploymentID, 10)},
		"status": {"exited", "dead"},
	})
	if err != nil {
		return Container{}, err
	}
	var stale []struct {
		ID string `json:"Id"`
	}
	if err := d.call(ctx, http.MethodGet, "/containers/json?all=true&filters="+url.QueryEscape(string(filters)), nil, http.StatusOK, &stale); err != nil {
		return Container{}, err
	}
	for _, old := range stale {
		if err := d.call(ctx, http.MethodDelete, "/containers/"+url.PathEscape(old.ID), nil, http.StatusNoContent, nil); err != nil && !errors.Is(err, errNotFound) {
			return Container{}, err
		}
	}
	var created struct {
		ID string `json:"Id"`
	}
	if err := d.call(ctx, http.MethodPost, "/containers/create?name="+url.QueryEscape(spec.Name), body, http.StatusCreated, &created); err != nil {
		return Container{}, err
	}
	if err := d.call(ctx, http.MethodPost, "/containers/"+created.ID+"/start", nil, http.StatusNoContent, nil); err != nil {
		return Container{}, errors.Join(err, d.Remove(context.WithoutCancel(ctx), created.ID))
	}
	found, err := d.list(ctx, map[string][]string{"id": {created.ID}})
	if err != nil || len(found) == 0 {
		if err == nil {
			err = fmt.Errorf("%w: container exited right after start", ErrDocker)
		}
		return Container{}, errors.Join(err, d.Remove(context.WithoutCancel(ctx), created.ID))
	}
	return found[0], nil
}

// Find rejects ambiguous deployment ownership instead of choosing a writer by list order.
func (d *Driver) Find(ctx context.Context, deploymentID int64) (Container, bool, error) {
	found, err := d.list(ctx, map[string][]string{"label": {labelDeployment + "=" + strconv.FormatInt(deploymentID, 10)}})
	if err != nil || len(found) == 0 {
		return Container{}, false, err
	}
	if len(found) != 1 {
		return Container{}, false, fmt.Errorf("%w: 部署存在多个运行实例", ErrDocker)
	}
	return found[0], true, nil
}

// List returns every running container this platform manages.
func (d *Driver) List(ctx context.Context) ([]Container, error) {
	return d.list(ctx, map[string][]string{})
}

// list queries running managed containers and resolves the address the API reaches each one at.
func (d *Driver) list(ctx context.Context, filters map[string][]string) ([]Container, error) {
	filters["label"] = append(filters["label"], labelManagedBy+"="+managedBy)
	filters["status"] = []string{"running"}
	encoded, err := json.Marshal(filters)
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID      string            `json:"Id"`
		Names   []string          `json:"Names"`
		Labels  map[string]string `json:"Labels"`
		Created int64             `json:"Created"`
		Ports   []struct {
			IP          string `json:"IP"`
			PrivatePort int    `json:"PrivatePort"`
			PublicPort  int    `json:"PublicPort"`
		} `json:"Ports"`
	}
	if err := d.call(ctx, http.MethodGet, "/containers/json?filters="+url.QueryEscape(string(encoded)), nil, http.StatusOK, &rows); err != nil {
		return nil, err
	}
	items := make([]Container, 0, len(rows))
	for _, row := range rows {
		item := Container{ID: row.ID, LaunchID: row.Labels[labelLaunch], Created: time.Unix(row.Created, 0)}
		item.AppID, _ = strconv.ParseInt(row.Labels[labelAppID], 10, 64)
		item.DeploymentID, _ = strconv.ParseInt(row.Labels[labelDeployment], 10, 64)
		if d.cfg.PublishLoopback {
			for _, port := range row.Ports {
				if port.PrivatePort == ContainerPort && port.PublicPort > 0 && port.IP == "127.0.0.1" {
					item.BaseURL = fmt.Sprintf("http://127.0.0.1:%d", port.PublicPort)
				}
			}
		} else if len(row.Names) > 0 {
			item.BaseURL = fmt.Sprintf("http://%s:%d", strings.TrimPrefix(row.Names[0], "/"), ContainerPort)
		}
		// Docker can list a container before its port is published; it is not reachable yet.
		if item.BaseURL != "" {
			items = append(items, item)
		}
	}
	return items, nil
}

// Remove stops and deletes a container; a container that is already gone is not an error.
func (d *Driver) Remove(ctx context.Context, id string) error {
	err := d.call(ctx, http.MethodDelete, "/containers/"+url.PathEscape(id)+"?force=true", nil, http.StatusNoContent, nil)
	if errors.Is(err, errNotFound) {
		return nil
	}
	return err
}

// Logs returns up to tail recent lines of a container's stdout and stderr.
func (d *Driver) Logs(ctx context.Context, id string, tail int) ([]LogLine, error) {
	query := fmt.Sprintf("/containers/%s/logs?stdout=1&stderr=1&timestamps=1&tail=%d", url.PathEscape(id), tail)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.cfg.ProxyURL+query, nil)
	if err != nil {
		return nil, err
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrDocker, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, statusError(resp)
	}
	return parseLogs(io.LimitReader(resp.Body, 4<<20))
}

// parseLogs decodes Docker's multiplexed log stream: an 8-byte header (stream, 3 padding bytes, big-endian size), then the frame.
func parseLogs(r io.Reader) ([]LogLine, error) {
	lines := make([]LogLine, 0, 64)
	header := make([]byte, 8)
	for {
		if _, err := io.ReadFull(r, header); err != nil {
			if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				return lines, nil
			}
			return lines, err
		}
		frame := make([]byte, binary.BigEndian.Uint32(header[4:]))
		if _, err := io.ReadFull(r, frame); err != nil {
			return lines, nil
		}
		stream := "stdout"
		if header[0] == 2 {
			stream = "stderr"
		}
		for _, raw := range strings.Split(strings.TrimRight(string(frame), "\n"), "\n") {
			stamp, text, _ := strings.Cut(raw, " ")
			at, err := time.Parse(time.RFC3339Nano, stamp)
			if err != nil {
				at, text = time.Time{}, raw
			}
			lines = append(lines, LogLine{Time: at, Stream: stream, Text: text})
		}
	}
}

var errNotFound = errors.New("appruntime: not found")

// call sends one JSON request and decodes the JSON answer into out when out is not nil.
func (d *Driver) call(ctx context.Context, method, endpoint string, body any, want int, out any) error {
	var payload io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		payload = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, d.cfg.ProxyURL+endpoint, payload)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrDocker, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return errNotFound
	}
	if resp.StatusCode != want {
		return statusError(resp)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// statusError keeps Docker's own message, which names the missing image or the bad mount.
func statusError(resp *http.Response) error {
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
	var decoded struct {
		Message string `json:"message"`
	}
	message := strings.TrimSpace(string(raw))
	if json.Unmarshal(raw, &decoded) == nil && decoded.Message != "" {
		message = decoded.Message
	}
	return fmt.Errorf("%w: %d %s", ErrDocker, resp.StatusCode, message)
}
