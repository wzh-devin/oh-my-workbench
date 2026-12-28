package docker

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

type Endpoint struct {
	NetworkID, IPAddress string
	IPAMConfig           *IPAMConfig `json:",omitempty"`
	Aliases              []string    `json:",omitempty"`
}
type IPAMConfig struct{ IPv4Address string }
type Container struct {
	ID, Image, Name string
	Config          struct{ Labels map[string]string }
	State           struct {
		StartedAt string
		ExitCode  int
		OOMKilled bool
		Running   bool
		Status    string
	}
	HostConfig      HostConfig
	NetworkSettings struct {
		Networks map[string]Endpoint
	}
}
type ContainerSpec struct {
	Image            string
	User             string   `json:",omitempty"`
	Entrypoint       []string `json:",omitempty"`
	WorkingDir       string   `json:",omitempty"`
	Cmd              []string `json:",omitempty"`
	Env              []string
	Labels           map[string]string
	Healthcheck      *Healthcheck `json:",omitempty"`
	HostConfig       HostConfig
	NetworkingConfig *NetworkingConfig `json:",omitempty"`
}
type NetworkingConfig struct{ EndpointsConfig map[string]Endpoint }
type Healthcheck struct{ Test []string }
type HostConfig struct {
	AutoRemove                              bool `json:",omitempty"`
	NetworkMode                             string
	Init                                    bool
	ReadonlyRootfs                          bool
	PidsLimit, Memory, MemorySwap, NanoCpus int64
	CapDrop, SecurityOpt, ExtraHosts, Binds []string
	Tmpfs                                   map[string]string
	LogConfig                               *LogConfig `json:",omitempty"`
}
type LogConfig struct {
	Type   string
	Config map[string]string `json:",omitempty"`
}

// CreateContainer allocates a stopped container, optionally with a stable name.
func (c *Client) CreateContainer(ctx context.Context, name string, spec ContainerSpec) (string, error) {
	path := "/containers/create"
	if name != "" {
		path += "?name=" + url.QueryEscape(name)
	}
	return c.create(ctx, path, spec)
}

// Container reads only ownership, runtime and network metadata, omitting environment secrets.
func (c *Client) Container(ctx context.Context, id string) (Container, error) {
	var result Container
	err := c.request(ctx, http.MethodGet, "/containers/"+url.PathEscape(id)+"/json", nil, &result)
	if err == nil && result.ID != id {
		return Container{}, errors.New("container identity mismatch")
	}
	return result, err
}

type Summary struct {
	ID     string
	Labels map[string]string
}

// Containers includes stopped instances so interrupted creations can be recovered.
func (c *Client) Containers(ctx context.Context, labels ...string) ([]Summary, error) {
	var result []Summary
	err := c.request(ctx, http.MethodGet, "/containers/json"+filters(labels)+"&all=1", nil, &result)
	return result, err
}

// Start waits for Docker to acknowledge the start, including an already running container.
func (c *Client) Start(ctx context.Context, id string) error {
	return c.request(ctx, http.MethodPost, "/containers/"+url.PathEscape(id)+"/start", nil, nil)
}

// Stop allows a bounded shutdown interval before the Engine terminates the process.
func (c *Client) Stop(ctx context.Context, id string, seconds int) error {
	return c.request(ctx, http.MethodPost, "/containers/"+url.PathEscape(id)+"/stop?t="+strconv.Itoa(seconds), nil, nil)
}

// RemoveContainer never forces destruction of a running instance.
func (c *Client) RemoveContainer(ctx context.Context, id string) error {
	err := c.request(ctx, http.MethodDelete, "/containers/"+url.PathEscape(id), nil, nil)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	return err
}

// WaitRemoved lets Docker own removal of a stopped auto-remove container, including races with inspection.
func (c *Client) WaitRemoved(ctx context.Context, id string) error {
	var result struct{ Error *struct{ Message string } }
	err := c.request(ctx, http.MethodPost, "/containers/"+url.PathEscape(id)+"/wait?condition=removed", nil, &result)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if result.Error != nil {
		return errors.New("automatic build cleanup failed")
	}
	return nil
}

// RemoveHomes deletes only exact digest-suffixed volumes of the supplied private workspace prefix.
func (c *Client) RemoveHomes(ctx context.Context, prefix string) error {
	var inventory struct{ Volumes []struct{ Name string } }
	if err := c.request(ctx, http.MethodGet, "/volumes", nil, &inventory); err != nil {
		return err
	}
	for _, volume := range inventory.Volumes {
		suffix, ok := strings.CutPrefix(volume.Name, prefix)
		if !ok || !FullID.MatchString(suffix) {
			continue
		}
		if err := c.request(ctx, http.MethodDelete, "/volumes/"+url.PathEscape(volume.Name), nil, nil); err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
	}
	return nil
}
