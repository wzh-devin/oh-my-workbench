package docker

import (
	"context"

	"errors"
	"net/http"
	"net/url"
)

type Network struct {
	ID, Name        string
	Internal        bool
	Labels, Options map[string]string
	Containers      map[string]struct {
		Name        string
		IPv4Address string
	}
	IPAM struct{ Config []struct{ Subnet string } }
}

// Network requires an exact network ID and a configured address pool.
func (c *Client) Network(ctx context.Context, id string) (Network, error) {
	var n Network
	err := c.request(ctx, http.MethodGet, "/networks/"+url.PathEscape(id), nil, &n)
	if err == nil && (n.ID != id || len(n.IPAM.Config) == 0) {
		return Network{}, errors.New("invalid Docker network")
	}
	return n, err
}

// CreateNetwork confines each application to a separate internal bridge.
func (c *Client) CreateNetwork(ctx context.Context, name, subnet string, labels, options map[string]string) (string, error) {
	return c.create(ctx, "/networks/create", map[string]any{"Name": name, "IPAM": map[string]any{"Config": []map[string]string{{"Subnet": subnet}}}, "Driver": "bridge", "Internal": true, "Labels": labels, "Options": options})
}

// Networks finds allocations made before an interrupted checkpoint.
func (c *Client) Networks(ctx context.Context, label string) ([]Network, error) {
	var result []Network
	err := c.request(ctx, http.MethodGet, "/networks"+filters([]string{label}), nil, &result)
	return result, err
}

// RemoveNetwork tolerates a lost acknowledgement of a previous deletion.
func (c *Client) RemoveNetwork(ctx context.Context, id string) error {
	err := c.request(ctx, http.MethodDelete, "/networks/"+url.PathEscape(id), nil, nil)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	return err
}

// Connect attaches only the configured shared gateway to the assigned private address.
func (c *Client) Connect(ctx context.Context, network, container, addr string) error {
	return c.request(ctx, http.MethodPost, "/networks/"+network+"/connect", map[string]any{"Container": container, "EndpointConfig": Endpoint{IPAMConfig: &IPAMConfig{IPv4Address: addr}}}, nil)
}

// Disconnect detaches a verified gateway without stopping or deleting it.
func (c *Client) Disconnect(ctx context.Context, network, container string) error {
	return c.request(ctx, http.MethodPost, "/networks/"+network+"/disconnect", map[string]string{"Container": container}, nil)
}
