// Package docker implements the Engine operations used by the sandbox runtime and executor.
package docker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

var ErrPoolOverlap = errors.New("Docker network pool overlaps")
var ErrNotFound = errors.New("Docker resource not found")
var FullID = regexp.MustCompile("^[0-9a-f]{64}$")

type Client struct {
	http   *http.Client
	socket string
}

// NewClient keeps all Docker traffic on the configured local socket.
func NewClient(socket string) *Client {
	transport := &http.Transport{IdleConnTimeout: time.Minute, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var dial net.Dialer
		return dial.DialContext(ctx, "unix", socket)
	}}
	return &Client{socket: socket, http: &http.Client{Timeout: 30 * time.Second, Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// request accepts a stream decoder for multiplexed output and otherwise decodes JSON.
// Never propagate Engine error bodies, which can include configuration secrets.
func (c *Client) request(ctx context.Context, method, path string, body, out any) error {
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://docker/v1.47"+path, &buf)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound:
		return fmt.Errorf("%s %s: %w", method, req.URL.Path, ErrNotFound)
	case resp.StatusCode == http.StatusNotModified && method == http.MethodPost && out == nil:
		return nil
	case resp.StatusCode < 200 || resp.StatusCode >= 300:
		if path == "/networks/create" {
			var failure struct{ Message string }
			if err := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&failure); err == nil && strings.Contains(failure.Message, "Pool overlaps") {
				return ErrPoolOverlap
			}
		}
		return fmt.Errorf("docker %s %s: %s", method, req.URL.Path, resp.Status)
	}
	if out == nil {
		_, err = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return err
	}
	if decode, ok := out.(func(io.Reader) error); ok {
		return decode(resp.Body)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(out)
}

// Ping verifies that the Engine is reachable through the local transport.
func (c *Client) Ping(ctx context.Context) error {
	return c.request(ctx, http.MethodGet, "/_ping", nil, nil)
}

// create returns only a complete immutable ID, never a short prefix or name.
func (c *Client) create(ctx context.Context, path string, body any) (string, error) {
	var result struct{ ID string }
	if err := c.request(ctx, http.MethodPost, path, body, &result); err != nil {
		return "", err
	}
	if !FullID.MatchString(result.ID) {
		return "", errors.New("incomplete Docker resource ID")
	}
	return result.ID, nil
}

// filters encodes label selectors as one query parameter.
func filters(labels []string) string {
	raw, _ := json.Marshal(map[string][]string{"label": labels})
	return "?filters=" + url.QueryEscape(string(raw))
}

// Image validates a preloaded immutable artifact before it can be used.
func (c *Client) Image(ctx context.Context, ref, platform string) (string, error) {
	var image struct {
		ID, Os, Architecture string
		Config               struct{ Volumes map[string]json.RawMessage }
	}
	if err := c.request(ctx, http.MethodGet, "/images/"+url.PathEscape(ref)+"/json", nil, &image); err != nil {
		return "", err
	}
	if len(image.Config.Volumes) > 0 || image.Os+"/"+image.Architecture != platform || image.ID == "" {
		return "", errors.New("unsupported image volumes or platform")
	}
	return image.ID, nil
}
