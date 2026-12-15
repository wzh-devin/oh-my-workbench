package workbenchstorage

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

// TreeFile is one regular file of an agent home tree.
type TreeFile struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// Tree is the storage-computed identity of a directory: its home-relative root, content digest and files.
type Tree struct {
	Root   string     `json:"root"`
	Digest string     `json:"digest"`
	Files  []TreeFile `json:"files"`
}

// HomeClient calls the agent home API with its own credential. Only the Go API holds it.
type HomeClient struct{ client *Client }

// NewHomeClient creates a home client for the same storage service with the distinct home token.
func NewHomeClient(baseURL, token string) (*HomeClient, error) {
	// Package uploads are larger than workspace edits; callers bound each request with a context deadline.
	client, err := NewClient(Config{BaseURL: baseURL, Token: token, HTTPClient: &http.Client{Timeout: 2 * time.Minute}})
	if err != nil {
		return nil, err
	}
	return &HomeClient{client: client}, nil
}

// ListSkills returns the names of user skill directories that contain SKILL.md.
func (h *HomeClient) ListSkills(ctx context.Context) ([]string, error) {
	var out struct {
		Names []string `json:"names"`
	}
	err := h.client.doJSON(ctx, http.MethodGet, "/home/skills", nil, &out)
	return out.Names, err
}

// DeleteSkill removes a user skill directory.
func (h *HomeClient) DeleteSkill(ctx context.Context, name string) error {
	return h.client.doJSON(ctx, http.MethodDelete, "/home/skills/"+url.PathEscape(name), nil, nil)
}

// ForkSkill copies dir of an immutable tree into a new editable skills/<name> directory.
func (h *HomeClient) ForkSkill(ctx context.Context, name, root, dir string) error {
	return h.client.doJSON(ctx, http.MethodPost, "/home/skills/"+url.PathEscape(name)+"/fork", map[string]string{"from": root, "dir": dir}, nil)
}

// SnapshotSkill freezes the current content of skills/<name> as a content-addressed revision.
func (h *HomeClient) SnapshotSkill(ctx context.Context, name string) (Tree, error) {
	var tree Tree
	err := h.client.doJSON(ctx, http.MethodPost, "/home/snapshots", map[string]string{"skill": name}, &tree)
	return tree, err
}

// Stage uploads a tar package into cache/staging/<id> and returns the storage-computed digest.
func (h *HomeClient) Stage(ctx context.Context, id string, archive []byte) (Tree, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, h.client.baseURL+"/home/staging/"+url.PathEscape(id), bytes.NewReader(archive))
	if err != nil {
		return Tree{}, err
	}
	req.Header.Set("Authorization", "Bearer "+h.client.token)
	req.Header.Set("Content-Type", "application/x-tar")
	resp, err := h.client.client.Do(req)
	if err != nil {
		return Tree{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()
	var tree Tree
	return tree, decodeStorageResponse(resp, &tree)
}

// Publish moves a staged package to its immutable plugins/ directory after checking the digest again.
func (h *HomeClient) Publish(ctx context.Context, id, target, digest string) (Tree, error) {
	var tree Tree
	err := h.client.doJSON(ctx, http.MethodPost, "/home/staging/"+url.PathEscape(id)+"/publish", map[string]string{"target": target, "digest": digest}, &tree)
	return tree, err
}

// DropStaging discards an unpublished staging directory.
func (h *HomeClient) DropStaging(ctx context.Context, id string) error {
	return h.client.doJSON(ctx, http.MethodDelete, "/home/staging/"+url.PathEscape(id), nil, nil)
}

// DescribeTree recomputes the files and digest of an immutable tree.
func (h *HomeClient) DescribeTree(ctx context.Context, root string) (Tree, error) {
	var tree Tree
	err := h.client.doJSON(ctx, http.MethodGet, "/home/trees?root="+url.QueryEscape(root), nil, &tree)
	return tree, err
}

// DeleteTree removes an immutable tree that no install references any more.
func (h *HomeClient) DeleteTree(ctx context.Context, root string) error {
	return h.client.doJSON(ctx, http.MethodDelete, "/home/trees?root="+url.QueryEscape(root), nil, nil)
}

// ReadTreeFile reads one file of an immutable tree, up to the storage read limit.
func (h *HomeClient) ReadTreeFile(ctx context.Context, root, name string) ([]byte, error) {
	endpoint := "/home/trees/file?root=" + url.QueryEscape(root) + "&path=" + url.QueryEscape(name)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, h.client.baseURL+endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+h.client.token)
	resp, err := h.client.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, parseStorageError(resp.StatusCode, resp.Body)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (2<<20)+1))
	if err == nil && len(data) > 2<<20 {
		err = ErrFileTooLarge
	}
	return data, err
}
