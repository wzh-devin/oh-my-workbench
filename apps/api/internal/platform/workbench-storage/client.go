package workbenchstorage

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"net/url"
	"slices"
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
	ErrConflict       = errors.New("workspacestorage: target exists with different content")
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
	clientCopy := *httpClient
	clientCopy.CheckRedirect = func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }
	return &Client{
		baseURL: baseURL,
		token:   token,
		client:  &clientCopy,
	}, nil
}

// Healthz 检查 workspace-storage 服务连通性与 Token 鉴权是否正常。
func (c *Client) Healthz(ctx context.Context) error {
	return c.doJSON(ctx, http.MethodGet, "/healthz", nil, nil)
}

// InitWorkspace 初始化工作空间
func (c *Client) InitWorkspace(ctx context.Context, rootKey string) error {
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

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", parseStorageError(resp.StatusCode, resp.Body)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (20<<20)+1))
	if err != nil {
		return nil, "", fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	if len(data) > 20<<20 {
		return nil, "", ErrFileTooLarge
	}
	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = http.DetectContentType(data)
	}
	return data, contentType, nil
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

	return decodeStorageResponse(resp, nil)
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

	return decodeStorageResponse(resp, respOut)
}

// decodeStorageResponse 统一解析文本请求与二进制上传的 JSON 回执。
func decodeStorageResponse(resp *http.Response, respOut any) error {
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return parseStorageError(resp.StatusCode, resp.Body)
	}

	var envelope struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&envelope); err != nil {
		return fmt.Errorf("%w: decode response: %v", ErrUnavailable, err)
	}
	if envelope.Code != 0 || len(envelope.Data) == 0 || string(envelope.Data) == "null" {
		return fmt.Errorf("%w: %s", ErrUnavailable, envelope.Message)
	}
	if respOut != nil {
		if err := json.Unmarshal(envelope.Data, respOut); err != nil {
			return fmt.Errorf("%w: decode data: %v", ErrUnavailable, err)
		}
	}
	return nil
}

func parseStorageError(statusCode int, body io.Reader) error {
	var errResp struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	}
	raw, _ := io.ReadAll(io.LimitReader(body, 2048))
	_ = json.Unmarshal(raw, &errResp)

	switch {
	case statusCode == http.StatusUnauthorized:
		return ErrUnauthorized
	case statusCode == http.StatusForbidden:
		return ErrPathEscape
	case statusCode == http.StatusNotFound:
		return ErrNotFound
	case statusCode == http.StatusConflict:
		return ErrConflict
	case statusCode == http.StatusRequestEntityTooLarge:
		return ErrFileTooLarge
	case statusCode == http.StatusUnsupportedMediaType:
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

// CreateFiles preflights a project as one add-only patch, never replacing workspace files.
func (c *Client) CreateFiles(ctx context.Context, rootKey string, files map[string]string) error {
	var patch strings.Builder
	patch.WriteString("*** Begin Patch\n")
	for _, name := range slices.Sorted(maps.Keys(files)) {
		if !fs.ValidPath(name) || strings.ContainsAny(name, "\r\n") {
			return ErrInvalidRequest
		}
		fmt.Fprintf(&patch, "*** Add File: %s\n", name)
		for _, line := range strings.Split(strings.TrimSuffix(files[name], "\n"), "\n") {
			patch.WriteString("+" + line + "\n")
		}
	}
	patch.WriteString("*** End Patch")
	var response struct {
		Complete bool `json:"complete"`
	}
	endpoint := "/workspaces/" + url.PathEscape(rootKey) + "/patch"
	if err := c.doJSON(ctx, http.MethodPost, endpoint, map[string]string{"patch": patch.String()}, &response); err != nil {
		return err
	}
	if !response.Complete {
		return ErrUnavailable
	}
	return nil
}
