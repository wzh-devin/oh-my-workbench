package sandbox

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	defaultDaemonPort     = 19090
	defaultIdleTTL        = 10 * time.Minute
	defaultGCInterval     = 1 * time.Minute
	defaultReadyTimeout   = 15 * time.Second
	defaultMemoryBytes    = 1 << 30       // 1 GiB
	defaultNanoCPUs       = 1_000_000_000 // 1 vCPU
	defaultPidsLimit      = int64(256)
	defaultManagedByLabel = "oh-my-workbench-sandbox"
)

const (
	labelManagedBy   = "omw.managed_by"
	labelWorkspaceID = "omw.workspace_id"
	labelRootKey     = "omw.root_key"
)

var safeIdentifierRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`)

// DockerProxyConfig 定义 DockerProxyProvider 的运行参数与资源隔离上限。
type DockerProxyConfig struct {
	ProxyBaseURL    string        // docker-socket-proxy 地址，如 http://docker-socket-proxy:2375
	NetworkName     string        // 隔离网络名，如 sandbox-net
	Image           string        // 默认沙箱镜像，如 omw-sandbox-daemon:latest
	HomeHostRoot    string        // Docker 主机上的 OMW_HOME，工作区与任务目录都由它派生
	DaemonPort      int           // 容器内 sandbox-daemon 监听端口，默认 19090
	IdleTTL         time.Duration // 空闲自动销毁阈值，默认 10m
	GCInterval      time.Duration // 后台回收扫描周期，默认 1m
	ReadyTimeout    time.Duration // 容器拉起后等待 /healthz 就绪的最大时长，默认 15s
	MemoryBytes     int64         // 内存上限，默认 1 GiB
	NanoCPUs        int64         // CPU 上限（1e9 = 1 核），默认 1 核
	PidsLimit       int64         // 进程数上限，默认 256
	ManagedByLabel  string        // 容器归属标签值，用于启动 Reaper 精准识别孤儿容器
	PublishLoopback bool          // 仅本地宿主机调试开启：将 DaemonPort 映射到 127.0.0.1 随机端口
	HTTPClient      *http.Client  // 可选自定义客户端，默认 30s 超时
	// EndpointURLBuilder 可选，用于将容器名和端口映射为访问地址；默认走 Docker 内网 DNS http://<name>:<port>。
	EndpointURLBuilder func(containerName string, port int) string
}

type leaseEntry struct {
	endpoint Endpoint
}

// DockerProxyProvider 通过受限的 docker-socket-proxy 实现即用即停的租约级沙箱调度。
type DockerProxyProvider struct {
	cfg    DockerProxyConfig
	client *http.Client

	mu     sync.RWMutex
	leases map[string]*leaseEntry
	sf     singleflight.Group
}

// NewDockerProxyProvider 校验必要配置并填充默认资源上限。
func NewDockerProxyProvider(cfg DockerProxyConfig) (*DockerProxyProvider, error) {
	cfg.ProxyBaseURL = strings.TrimRight(strings.TrimSpace(cfg.ProxyBaseURL), "/")
	cfg.NetworkName = strings.TrimSpace(cfg.NetworkName)
	cfg.Image = strings.TrimSpace(cfg.Image)
	cfg.HomeHostRoot = strings.TrimRight(strings.TrimSpace(cfg.HomeHostRoot), "/")

	if cfg.ProxyBaseURL == "" || cfg.NetworkName == "" || cfg.Image == "" || !path.IsAbs(cfg.HomeHostRoot) {
		return nil, errors.New("sandbox: ProxyBaseURL, NetworkName, Image and an absolute HomeHostRoot are required")
	}
	if cfg.DaemonPort <= 0 {
		cfg.DaemonPort = defaultDaemonPort
	}
	if cfg.IdleTTL <= 0 {
		cfg.IdleTTL = defaultIdleTTL
	}
	if cfg.GCInterval <= 0 {
		cfg.GCInterval = defaultGCInterval
	}
	if cfg.ReadyTimeout <= 0 {
		cfg.ReadyTimeout = defaultReadyTimeout
	}
	if cfg.MemoryBytes <= 0 {
		cfg.MemoryBytes = defaultMemoryBytes
	}
	if cfg.NanoCPUs <= 0 {
		cfg.NanoCPUs = defaultNanoCPUs
	}
	if cfg.PidsLimit <= 0 {
		cfg.PidsLimit = defaultPidsLimit
	}
	if cfg.ManagedByLabel == "" {
		cfg.ManagedByLabel = defaultManagedByLabel
	}
	if cfg.EndpointURLBuilder == nil {
		cfg.EndpointURLBuilder = func(containerName string, port int) string {
			return fmt.Sprintf("http://%s:%d", containerName, port)
		}
	}

	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{
			Timeout: 30 * time.Second,
		}
	}

	return &DockerProxyProvider{
		cfg:    cfg,
		client: httpClient,
		leases: make(map[string]*leaseEntry),
	}, nil
}

// Acquire 获取或按需拉起工作区沙箱；并发请求由 singleflight 合并，避免重复建容器。
func (p *DockerProxyProvider) Acquire(ctx context.Context, opts AcquireOptions) (*Endpoint, error) {
	if !safeIdentifierRe.MatchString(opts.WorkspaceID) || !safeIdentifierRe.MatchString(opts.RootKey) {
		return nil, ErrInvalidWorkspace
	}

	if ep, ok := p.tryReuseLease(ctx, opts.WorkspaceID); ok {
		return ep, nil
	}

	// 使用独立于单次请求取消的逻辑仅保护清理，拉起过程仍响应 ctx 超时/取消。
	val, err, _ := p.sf.Do(opts.WorkspaceID, func() (any, error) {
		if ep, ok := p.tryReuseLease(ctx, opts.WorkspaceID); ok {
			return ep, nil
		}
		return p.provision(ctx, opts)
	})
	if err != nil {
		return nil, err
	}
	ep := val.(*Endpoint)
	copied := *ep
	return &copied, nil
}

// Active snapshots an existing lease without keeping idle workspaces alive during panel polling.
func (p *DockerProxyProvider) Active(workspaceID string) (Endpoint, bool) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if entry := p.leases[workspaceID]; entry != nil {
		return entry.endpoint, true
	}
	return Endpoint{}, false
}

// Touch 刷新工作区沙箱的最后活跃时间。
func (p *DockerProxyProvider) Touch(workspaceID string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if entry, ok := p.leases[workspaceID]; ok {
		entry.endpoint.LastActiveAt = time.Now()
	}
}

// Release 移除内存租约并强制删除对应容器。
func (p *DockerProxyProvider) Release(ctx context.Context, workspaceID string) error {
	p.mu.Lock()
	entry, ok := p.leases[workspaceID]
	if ok {
		delete(p.leases, workspaceID)
	}
	p.mu.Unlock()

	if !ok {
		return nil
	}
	return p.removeContainer(ctx, entry.endpoint.ContainerID)
}

// ReapOrphans 查询所有带受管标签的容器，强制销毁未在当前内存租约表中的孤儿容器。
func (p *DockerProxyProvider) ReapOrphans(ctx context.Context) (int, error) {
	filtersJSON, err := json.Marshal(map[string][]string{
		"label": {
			fmt.Sprintf("%s=%s", labelManagedBy, p.cfg.ManagedByLabel),
		},
	})
	if err != nil {
		return 0, err
	}
	reqURL := fmt.Sprintf("%s/containers/json?all=1&filters=%s", p.cfg.ProxyBaseURL, url.QueryEscape(string(filtersJSON)))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return 0, err
	}

	resp, err := p.client.Do(req)
	if err != nil {
		return 0, fmt.Errorf("%w: list containers: %v", ErrProxyRequest, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return 0, fmt.Errorf("%w: list containers status %d: %s", ErrProxyRequest, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var containers []struct {
		ID string `json:"Id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&containers); err != nil {
		return 0, fmt.Errorf("%w: decode container list: %v", ErrProxyRequest, err)
	}

	activeIDs := p.snapshotActiveContainerIDs()
	reaped := 0
	for _, c := range containers {
		if _, active := activeIDs[c.ID]; active {
			continue
		}
		if err := p.removeContainer(ctx, c.ID); err != nil {
			slog.Warn("failed to reap orphan sandbox container", "container_id", c.ID, "error", err)
			continue
		}
		reaped++
		slog.Info("reaped orphan sandbox container", "container_id", c.ID)
	}
	return reaped, nil
}

// StartGC 周期性扫描并销毁超过 IdleTTL 未活跃的沙箱容器。
func (p *DockerProxyProvider) StartGC(ctx context.Context) {
	ticker := time.NewTicker(p.cfg.GCInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			p.collectIdle(ctx)
		}
	}
}

// Close 强制清理当前持有的全部活跃沙箱容器。
func (p *DockerProxyProvider) Close(ctx context.Context) error {
	p.mu.Lock()
	entries := make([]*leaseEntry, 0, len(p.leases))
	for id, entry := range p.leases {
		entries = append(entries, entry)
		delete(p.leases, id)
	}
	p.mu.Unlock()

	var firstErr error
	for _, entry := range entries {
		if err := p.removeContainer(ctx, entry.endpoint.ContainerID); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// tryReuseLease 检查已有租约是否健康；健康则续期返回，已失活则摘除旧租约。
func (p *DockerProxyProvider) tryReuseLease(ctx context.Context, workspaceID string) (*Endpoint, bool) {
	p.mu.RLock()
	entry, ok := p.leases[workspaceID]
	var ep Endpoint
	if ok {
		ep = entry.endpoint
	}
	p.mu.RUnlock()

	if !ok {
		return nil, false
	}

	probeCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	// 检查容器是否健康
	if err := p.checkHealth(probeCtx, ep.BaseURL, ep.Token); err == nil {
		p.mu.Lock()
		defer p.mu.Unlock()
		cur := p.leases[workspaceID]
		if cur == nil || cur.endpoint.ContainerID != ep.ContainerID {
			return nil, false
		}
		cur.endpoint.LastActiveAt = time.Now()
		ep = cur.endpoint
		return &ep, true
	}

	// 容器不健康，不可达，需要清理失效的租约，并且回收残留的容器
	p.mu.Lock()
	if cur, exists := p.leases[workspaceID]; exists && cur.endpoint.ContainerID == ep.ContainerID {
		delete(p.leases, workspaceID)
	}
	p.mu.Unlock()

	cleanupCtx, cancelCleanup := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelCleanup()
	// 清理回收旧容器
	_ = p.removeContainer(cleanupCtx, ep.ContainerID)
	return nil, false
}

// provision 创建单工作区挂载的临时容器、启动并等待 /healthz 握手成功。
func (p *DockerProxyProvider) provision(ctx context.Context, opts AcquireOptions) (*Endpoint, error) {
	token, err := randomHex(32)
	if err != nil {
		return nil, err
	}
	suffix, err := randomHex(4)
	if err != nil {
		return nil, err
	}

	image := strings.TrimSpace(opts.Image)
	if image == "" {
		image = p.cfg.Image
	}

	containerName := fmt.Sprintf("omw-sandbox-%s-%s", strings.ToLower(opts.WorkspaceID), suffix)
	// Both binds come from the same validated rootKey. Storage creates them first, so Docker never creates them as root.
	bindSource := path.Join(p.cfg.HomeHostRoot, "workspaces", opts.RootKey)
	jobsSource := path.Join(p.cfg.HomeHostRoot, "state/jobs", opts.RootKey)
	initTrue := true
	pidsLimit := p.cfg.PidsLimit

	hostConfig := map[string]any{
		"Init": &initTrue,
		// A replacement daemon recovers the job ledger independently of the user-visible workspace.
		// Skill releases and revisions are frozen content shared by all workspaces. Read-only binds of their parent
		// directories keep later installs visible without recreating the container, and expose no other home data.
		"Binds": []string{
			bindSource + ":/workspace:rw",
			jobsSource + ":/var/lib/omw/jobs:rw",
			path.Join(p.cfg.HomeHostRoot, "plugins") + ":" + path.Join(SkillHomeDir, "plugins") + ":ro",
			path.Join(p.cfg.HomeHostRoot, "state/skill-revisions") + ":" + path.Join(SkillHomeDir, "state/skill-revisions") + ":ro",
		},
		"NetworkMode": p.cfg.NetworkName,
		"Memory":      p.cfg.MemoryBytes,
		"NanoCpus":    p.cfg.NanoCPUs,
		"PidsLimit":   &pidsLimit,
		"CapDrop":     []string{"ALL"},
		"SecurityOpt": []string{"no-new-privileges:true"},
	}

	createBody := map[string]any{
		"Image": image,
		"Env": []string{
			"SANDBOX_TOKEN=" + token,
			"WORKSPACE_DIR=/workspace",
			"SANDBOX_JOB_DIR=/var/lib/omw/jobs",
			fmt.Sprintf("LISTEN_ADDR=:%d", p.cfg.DaemonPort),
		},
		"Labels": map[string]string{
			labelManagedBy:   p.cfg.ManagedByLabel,
			labelWorkspaceID: opts.WorkspaceID,
			labelRootKey:     opts.RootKey,
		},
		"HostConfig": hostConfig,
	}

	if p.cfg.PublishLoopback {
		portKey := fmt.Sprintf("%d/tcp", p.cfg.DaemonPort)
		createBody["ExposedPorts"] = map[string]any{portKey: struct{}{}}
		hostConfig["PortBindings"] = map[string]any{
			portKey: []map[string]string{{"HostIp": "127.0.0.1", "HostPort": ""}},
		}
	}

	containerID, err := p.createContainer(ctx, containerName, createBody)
	if err != nil {
		return nil, err
	}

	// 启动或握手任一步失败时立即销毁容器，防止泄漏孤儿容器。
	cleanupOnFail := func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = p.removeContainer(cleanupCtx, containerID)
	}

	if err := p.startContainer(ctx, containerID); err != nil {
		cleanupOnFail()
		return nil, err
	}

	baseURL := p.cfg.EndpointURLBuilder(containerName, p.cfg.DaemonPort)
	if p.cfg.PublishLoopback {
		hostPort, portErr := p.inspectLoopbackPort(ctx, containerID)
		if portErr != nil {
			cleanupOnFail()
			return nil, portErr
		}
		baseURL = fmt.Sprintf("http://127.0.0.1:%s", hostPort)
	}
	if err := p.waitUntilReady(ctx, baseURL, token); err != nil {
		cleanupOnFail()
		return nil, err
	}

	now := time.Now()
	ep := Endpoint{
		WorkspaceID:  opts.WorkspaceID,
		ContainerID:  containerID,
		BaseURL:      baseURL,
		Token:        token,
		CreatedAt:    now,
		LastActiveAt: now,
	}

	p.mu.Lock()
	p.leases[opts.WorkspaceID] = &leaseEntry{
		endpoint: ep,
	}
	p.mu.Unlock()

	slog.Info("sandbox container provisioned", "workspace_id", opts.WorkspaceID, "container_id", containerID, "container_name", containerName)
	return &ep, nil
}

// waitUntilReady 等待启动加载完毕
func (p *DockerProxyProvider) waitUntilReady(ctx context.Context, baseURL, token string) error {
	readCtx, cancel := context.WithTimeout(ctx, p.cfg.ReadyTimeout)
	defer cancel()

	ticker := time.NewTicker(150 * time.Millisecond)
	defer ticker.Stop()

	var lastErr error
	for {
		probeCtx, probeCancel := context.WithTimeout(readCtx, 2*time.Second)
		lastErr = p.checkHealth(probeCtx, baseURL, token)
		probeCancel()
		if lastErr == nil {
			// 探针正常，证明容器加载就绪完成，则直接退出
			return nil
		}

		select {
		case <-readCtx.Done():
			return fmt.Errorf("%w:%v", ErrDaemonNotReady, lastErr)
		case <-ticker.C:
		}
	}
}

// startContainer 启动容器
func (p *DockerProxyProvider) startContainer(ctx context.Context, containerID string) error {
	reqURL := fmt.Sprintf("%s/containers/%s/start", p.cfg.ProxyBaseURL, url.PathEscape(containerID))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, reqURL, nil)
	if err != nil {
		return err
	}

	resp, err := p.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: start container: %v", ErrProxyRequest, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusNoContent && resp.StatusCode != http.StatusNotModified {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("%w: start container status %d: %s", ErrProxyRequest, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

// checkHealth 检查容器健康性
func (p *DockerProxyProvider) checkHealth(ctx context.Context, baseURL, token string) error {
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodGet,
		strings.TrimRight(baseURL, "/")+"/healthz",
		nil,
	)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := p.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 512))

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("unexpected healthz status %d", resp.StatusCode)
	}
	return nil
}

// createContainer 创建容器
func (p *DockerProxyProvider) createContainer(ctx context.Context, name string, payload map[string]any) (string, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}

	reqURL := fmt.Sprintf("%s/containers/create?name=%s", p.cfg.ProxyBaseURL, url.QueryEscape(name))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, reqURL, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := p.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("%w: create container: %v", ErrProxyRequest, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusCreated {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return "", fmt.Errorf("%w: create container status %d: %s", ErrProxyRequest, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var out struct {
		ID string `json:"Id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil || out.ID == "" {
		return "", fmt.Errorf("%w: invalid create response", ErrProxyRequest)
	}
	return out.ID, nil
}

// inspectLoopbackPort 查询容器映射到宿主机 127.0.0.1 的随机端口，仅本地宿主机联调使用。
func (p *DockerProxyProvider) inspectLoopbackPort(ctx context.Context, containerID string) (string, error) {
	reqURL := fmt.Sprintf("%s/containers/%s/json", p.cfg.ProxyBaseURL, url.PathEscape(containerID))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return "", err
	}

	resp, err := p.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("%w: inspect container: %v", ErrProxyRequest, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return "", fmt.Errorf("%w: inspect container status %d: %s", ErrProxyRequest, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var out struct {
		NetworkSettings struct {
			Ports map[string][]struct {
				HostPort string `json:"HostPort"`
			} `json:"Ports"`
		} `json:"NetworkSettings"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", fmt.Errorf("%w: decode inspect response: %v", ErrProxyRequest, err)
	}
	portKey := fmt.Sprintf("%d/tcp", p.cfg.DaemonPort)
	bindings := out.NetworkSettings.Ports[portKey]
	if len(bindings) == 0 || bindings[0].HostPort == "" {
		return "", fmt.Errorf("%w: missing published host port for %s", ErrProxyRequest, portKey)
	}
	return bindings[0].HostPort, nil
}

// removeContainer 清理回收容器
func (p *DockerProxyProvider) removeContainer(ctx context.Context, containerID string) error {
	reqURL := fmt.Sprintf("%s/containers/%s?force=true&v=true", p.cfg.ProxyBaseURL, url.PathEscape(containerID))
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, reqURL, nil)

	if err != nil {
		return err
	}

	resp, err := p.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: remove container: %v", ErrProxyRequest, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusNoContent && resp.StatusCode != http.StatusNotFound {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("%w: remove container status %d: %s", ErrProxyRequest, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

// collectIdle rechecks the lease after probing the daemon because an acquisition may race with GC.
func (p *DockerProxyProvider) collectIdle(ctx context.Context) {
	var candidates []Endpoint
	p.mu.RLock()
	for _, entry := range p.leases {
		if time.Since(entry.endpoint.LastActiveAt) >= p.cfg.IdleTTL {
			candidates = append(candidates, entry.endpoint)
		}
	}
	p.mu.RUnlock()
	for _, ep := range candidates {
		probe, cancel := context.WithTimeout(ctx, 2*time.Second)
		retained, probeErr := p.hasRetainedJobs(probe, ep)
		cancel()
		p.mu.Lock()
		cur := p.leases[ep.WorkspaceID]
		if cur == nil || cur.endpoint.ContainerID != ep.ContainerID || cur.endpoint.LastActiveAt != ep.LastActiveAt {
			p.mu.Unlock()
			continue
		}
		// Keep the lease while a live daemon cannot report whether it owns a service.
		if probeErr != nil && time.Since(ep.LastActiveAt) < 10*time.Minute {
			p.mu.Unlock()
			continue
		}
		if probeErr != nil {
			healthCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
			p.mu.Unlock()
			alive := p.checkHealth(healthCtx, ep.BaseURL, ep.Token) == nil
			cancel()
			p.mu.Lock()
			cur = p.leases[ep.WorkspaceID]
			if alive || cur == nil || cur.endpoint != ep {
				p.mu.Unlock()
				continue
			}
		}
		if retained {
			cur.endpoint.LastActiveAt = time.Now()
			p.mu.Unlock()
			continue
		}
		delete(p.leases, ep.WorkspaceID)
		p.mu.Unlock()
		rmCtx, stop := context.WithTimeout(ctx, 10*time.Second)
		err := p.removeContainer(rmCtx, ep.ContainerID)
		stop()
		if err != nil {
			slog.Warn("failed to remove idle sandbox container", "container_id", ep.ContainerID, "error", err)
		}
	}
}

// hasRetainedJobs reads the daemon's bounded retention state before reclaiming an idle container.
func (p *DockerProxyProvider) hasRetainedJobs(ctx context.Context, ep Endpoint) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(ep.BaseURL, "/")+"/job-retention", nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bearer "+ep.Token)
	resp, err := p.client.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		// Older daemons only support foreground commands.
		return false, nil
	}
	var result struct {
		Data struct {
			Retained bool `json:"retained"`
		} `json:"data"`
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("retention status %d", resp.StatusCode)
	}
	err = json.NewDecoder(io.LimitReader(resp.Body, 1024)).Decode(&result)
	return result.Data.Retained, err
}

// snapshotActiveContainerIDs 存活容器ID集合
func (p *DockerProxyProvider) snapshotActiveContainerIDs() map[string]struct{} {
	p.mu.RLock()
	defer p.mu.RUnlock()
	out := make(map[string]struct{}, len(p.leases))
	for _, entry := range p.leases {
		out[entry.endpoint.ContainerID] = struct{}{}
	}
	return out
}

func randomHex(nBytes int) (string, error) {
	buf := make([]byte, nBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}
