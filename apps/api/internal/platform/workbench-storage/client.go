package workbenchstorage

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var (
	ErrUnauthorized   = errors.New("workspacestorage: unauthorized")
	ErrPathEscape     = errors.New("workspacestorage: path escapes workspace root")
	ErrNotFound       = errors.New("workspacestorage: path not found")
	ErrFileTooLarge   = errors.New("workspacestorage: file exceeds max size limit")
	ErrNotRegularFile = errors.New("workspacestorage: target path is not a regular file")
	ErrInvalidRequest = errors.New("workspacestorage: invalid request")
	ErrUnavailable    = errors.New("workspacestorage: service unavailable")
)

// FileEntry 表示工作区目录树中的单个文件或目录节点，与 workspace-storage 响应保持一致。
type FileEntry struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	IsDir bool   `json:"isDir"`
	Size  int64  `json:"size"`
}

// Config 定义 workspace-storage HTTP 客户端配置。
type Config struct {
	BaseURL    string
	Token      string
	HTTPClient *http.Client
}

// Client 封装 Go API 对独立文件面 workspace-storage 的全部鉴权 HTTP 调用。
type Client struct {
	baseURL string
	token   string
	client  *http.Client
}

// NewClient 校验配置并创建 workspace-storage 客户端。
func NewClient(cfg Config) (*Client, error) {
	baseURL := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	token := strings.TrimSpace(cfg.Token)
	if baseURL == "" || token == "" {
		return nil, errors.New("workspacestorage: BaseURL and Token are required")
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Second}
	}
	return &Client{
		baseURL: baseURL,
		token:   token,
		client:  httpClient,
	}, nil
}

// Healthz 检查 workspace-storage 服务连通性与 Token 鉴权是否正常。
func (c *Client) Healthz(ctx context.Context) error {
	return c.doJSON(ctx, http.MethodGet, "/healthz", nil, nil)
}

// InitWorkspace 初始化工作空间
func (c *Client) InitWorkspace(ctx context.Context, rootKey string) (error) {
	endpoint := fmt.Sprintf("/workspaces/%s/init", url.PathEscape(rootKey))
	return c.doJSON(ctx, http.MethodPost, endpoint, nil, nil)
}

// DeleteWorkspace 递归删除指定工作区的物理目录。
func (c *Client) DeleteWorkspace(ctx context.Context, rootKey string) error {
	endpoint := fmt.Sprintf("/workspaces/%s", url.PathEscape(rootKey))
	return c.doJSON(ctx, http.MethodDelete, endpoint, nil, nil)
}

// ListTree 列出工作区内指定相对路径下的直接子项。
func (c *Client) ListTree(ctx context.Context, rootKey, relPath string) ([]FileEntry, error) {
	endpoint := fmt.Sprintf("/workspaces/%s/tree?path=%s", url.PathEscape(rootKey), url.QueryEscape(relPath))
	var out struct {
		Items []FileEntry `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, endpoint, nil, &out); err != nil {
		return nil, err
	}
	if out.Items == nil {
		return []FileEntry{}, nil
	}
	return out.Items, nil
}

// ReadFile 读取工作区内指定相对路径的文本文件内容。
func (c *Client) ReadFile(ctx context.Context, rootKey, relPath string) (string, error) {
	endpoint := fmt.Sprintf("/workspaces/%s/file?path=%s", url.PathEscape(rootKey), url.QueryEscape(relPath))
	var out struct {
		Content string `json:"content"`
	}
	if err := c.doJSON(ctx, http.MethodGet, endpoint, nil, &out); err != nil {
		return "", err
	}
	return out.Content, nil
}

// ReadFileBytes 读取工作区内指定相对路径的原始二进制文件（图片、Office、PDF 等）。
func (c *Client) ReadFileBytes(ctx context.Context, rootKey, relPath string) ([]byte, string, error) {
	endpoint := fmt.Sprintf("/workspaces/%s/file/raw?path=%s", url.PathEscape(rootKey), url.QueryEscape(relPath))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+endpoint, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()

	data, err := io.ReadAll(io.LimitReader(resp.Body, (20<<20)+1))
	if err != nil {
		return nil, "", fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		contentType := resp.Header.Get("Content-Type")
		if contentType == "" {
			contentType = http.DetectContentType(data)
		}
		return data, contentType, nil
	}
	switch resp.StatusCode {
	case http.StatusNotFound:
		return nil, "", ErrNotFound
	case http.StatusForbidden:
		return nil, "", ErrPathEscape
	case http.StatusRequestEntityTooLarge:
		return nil, "", ErrFileTooLarge
	default:
		return nil, "", fmt.Errorf("%w: status %d", ErrUnavailable, resp.StatusCode)
	}
}

// WriteFile 原子写入工作区内指定相对路径的文本文件内容。
func (c *Client) WriteFile(ctx context.Context, rootKey, relPath, content string) error {
	endpoint := fmt.Sprintf("/workspaces/%s/file", url.PathEscape(rootKey))
	payload := map[string]string{
		"path":    relPath,
		"content": content,
	}
	return c.doJSON(ctx, http.MethodPut, endpoint, payload, nil)
}

// WriteFileBytes 原子写入工作区内指定相对路径的二进制文件内容（图片、Office、PDF 等）。
func (c *Client) WriteFileBytes(ctx context.Context, rootKey, relPath string, data []byte) error {
	endpoint := fmt.Sprintf("/workspaces/%s/file/raw?path=%s", url.PathEscape(rootKey), url.QueryEscape(relPath))
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, c.baseURL+endpoint, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Content-Type", "application/octet-stream")

	resp, err := c.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return nil
	}
	var errResp struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(body, &errResp)
	switch resp.StatusCode {
	case http.StatusNotFound:
		return ErrNotFound
	case http.StatusForbidden:
		return ErrPathEscape
	case http.StatusRequestEntityTooLarge:
		return ErrFileTooLarge
	default:
		if errResp.Message != "" {
			return fmt.Errorf("%w: %s", ErrUnavailable, errResp.Message)
		}
		return fmt.Errorf("%w: status %d", ErrUnavailable, resp.StatusCode)
	}
}

func (c *Client) doJSON(ctx context.Context, method, pathWithQuery string, reqBody any, respOut any) error {
	var bodyReader io.Reader
	if reqBody != nil {
		raw, err := json.Marshal(reqBody)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(raw)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+pathWithQuery, bodyReader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return parseStorageError(resp.StatusCode, resp.Body)
	}

	if respOut == nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1024))
		return nil
	}
	if err := json.NewDecoder(resp.Body).Decode(respOut); err != nil {
		return fmt.Errorf("%w: decode response: %v", ErrUnavailable, err)
	}
	return nil
}

func parseStorageError(statusCode int, body io.Reader) error {
	var errResp struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	raw, _ := io.ReadAll(io.LimitReader(body, 2048))
	_ = json.Unmarshal(raw, &errResp)

	switch {
	case statusCode == http.StatusUnauthorized || errResp.Code == "UNAUTHORIZED":
		return ErrUnauthorized
	case statusCode == http.StatusForbidden || errResp.Code == "PATH_ESCAPE":
		return ErrPathEscape
	case statusCode == http.StatusNotFound || errResp.Code == "NOT_FOUND":
		return ErrNotFound
	case statusCode == http.StatusRequestEntityTooLarge || errResp.Code == "FILE_TOO_LARGE":
		return ErrFileTooLarge
	case errResp.Code == "NOT_REGULAR_FILE":
		return ErrNotRegularFile
	case statusCode == http.StatusBadRequest:
		if errResp.Message != "" {
			return fmt.Errorf("%w: %s", ErrInvalidRequest, errResp.Message)
		}
		return ErrInvalidRequest
	default:
		msg := strings.TrimSpace(errResp.Message)
		if msg == "" {
			msg = strings.TrimSpace(string(raw))
		}
		return fmt.Errorf("%w: status %d: %s", ErrUnavailable, statusCode, msg)
	}
}