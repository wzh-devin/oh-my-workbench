package format

import (
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
)

var (
	serverName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$`)
	// A placeholder is a user-configured secret slot; Claude uses ${VAR}, Codex and others {{VAR}} or $VAR.
	placeholder   = regexp.MustCompile(`^\$\{[A-Za-z_][A-Za-z0-9_]*\}$|^\{\{\s*[A-Za-z_][A-Za-z0-9_.]*\s*\}\}$|^\$[A-Za-z_][A-Za-z0-9_]*$`)
	secretQueries = regexp.MustCompile(`(?i)token|key|secret|password|auth|signature`)
)

type rawServer struct {
	Type          string            `json:"type"`
	Transport     string            `json:"transport"`
	URL           string            `json:"url"`
	Headers       map[string]string `json:"headers"`
	Command       string            `json:"command"`
	HeadersHelper string            `json:"headersHelper"`
	OAuth         json.RawMessage   `json:"oauth"`
	BearerEnv     string            `json:"bearer_token_env_var"`
}

// ParseMCPConfig reads an mcpServers wrapper or a bare name-to-server map. Secrets in the config reject it outright.
func ParseMCPConfig(data []byte, file string) ([]plugin_domain.Server, []plugin_domain.Diagnostic, error) {
	var top map[string]json.RawMessage
	if err := json.Unmarshal(trimBOM(data), &top); err != nil {
		return nil, nil, fmt.Errorf("%w: %s 不是有效的 JSON 对象", plugin_domain.ErrPackageInvalid, file)
	}
	if wrapped, ok := top["mcpServers"]; ok {
		top = nil
		if err := json.Unmarshal(wrapped, &top); err != nil {
			return nil, nil, fmt.Errorf("%w: %s 的 mcpServers 必须是对象", plugin_domain.ErrPackageInvalid, file)
		}
	}
	names := make([]string, 0, len(top))
	for name := range top {
		names = append(names, name)
	}
	sort.Strings(names)
	var servers []plugin_domain.Server
	var diags []plugin_domain.Diagnostic
	for _, name := range names {
		var raw rawServer
		if !serverName.MatchString(name) || json.Unmarshal(top[name], &raw) != nil {
			diags = append(diags, plugin_domain.Diagnostic{Level: plugin_domain.DiagnosticError, Path: file, Message: fmt.Sprintf("MCP 服务 %q 无效", name)})
			continue
		}
		server, err := normalizeServer(name, raw)
		if err != nil {
			return nil, nil, err
		}
		if server.Reason != "" {
			level := plugin_domain.DiagnosticWarning
			if server.Status == plugin_domain.StatusBlocked {
				level = plugin_domain.DiagnosticError
			}
			diags = append(diags, plugin_domain.Diagnostic{Level: level, Path: file, Message: name + ": " + server.Reason})
		}
		servers = append(servers, server)
	}
	return servers, diags, nil
}

// normalizeServer classifies one server. Only remote streamable HTTP with no auth or a bearer slot can run.
func normalizeServer(name string, raw rawServer) (plugin_domain.Server, error) {
	server := plugin_domain.Server{Name: name, Transport: plugin_domain.TransportHTTP, URL: raw.URL, Auth: plugin_domain.AuthNone, Status: plugin_domain.StatusReady}
	kind := strings.ToLower(raw.Type)
	if kind == "" {
		kind = strings.ToLower(raw.Transport)
	}
	switch {
	case raw.Command != "" || kind == "stdio":
		server.Transport, server.URL = plugin_domain.TransportStdio, ""
		server.Status, server.Reason = plugin_domain.StatusUnsupported, "本地进程需要隔离沙箱，暂不支持"
		return server, nil
	case kind == "sse":
		server.Transport = plugin_domain.TransportSSE
		server.Status, server.Reason = plugin_domain.StatusUnsupported, "旧版 SSE 传输暂不支持，请改用 Streamable HTTP"
		return server, nil
	case kind != "" && kind != "http" && kind != "streamable-http" && kind != "streamablehttp":
		server.Status, server.Reason = plugin_domain.StatusUnsupported, fmt.Sprintf("不支持的传输类型 %q", raw.Type)
		return server, nil
	}
	target, err := url.Parse(raw.URL)
	if err != nil || target.Scheme != "https" || target.Host == "" || strings.Contains(raw.URL, "${") || strings.Contains(raw.URL, "{{") {
		server.Status, server.Reason = plugin_domain.StatusUnsupported, "服务地址必须是固定的 HTTPS 地址"
		return server, nil
	}
	if target.User != nil {
		return server, plugin_domain.ErrSecretInManifest
	}
	for key := range target.Query() {
		if secretQueries.MatchString(key) {
			return server, plugin_domain.ErrSecretInManifest
		}
	}
	target.Fragment = ""
	server.URL = target.String()
	for header, value := range raw.Headers {
		token, bearer := strings.CutPrefix(strings.TrimSpace(value), "Bearer ")
		switch {
		case strings.EqualFold(header, "Authorization") && bearer && placeholder.MatchString(strings.TrimSpace(token)):
			server.Auth = plugin_domain.AuthBearer
		case placeholder.MatchString(strings.TrimSpace(value)) || strings.Contains(value, "${"):
			server.Status, server.Reason = plugin_domain.StatusUnsupported, fmt.Sprintf("请求头 %s 需要原平台的变量注入", header)
		case strings.EqualFold(header, "Authorization") || secretQueries.MatchString(header):
			return server, plugin_domain.ErrSecretInManifest
		}
	}
	if raw.BearerEnv != "" {
		server.Auth = plugin_domain.AuthBearer
	}
	switch {
	case server.Status != plugin_domain.StatusReady:
	case raw.HeadersHelper != "":
		server.Status, server.Reason = plugin_domain.StatusUnsupported, "headersHelper 需要在本机执行命令"
	case len(raw.OAuth) > 0 && string(raw.OAuth) != "null":
		server.Auth = plugin_domain.AuthOAuth2
		server.Status, server.Reason = plugin_domain.StatusUnsupported, "需要 OAuth 授权，暂不支持"
	case server.Auth == plugin_domain.AuthBearer:
		server.Status = plugin_domain.StatusNeedsSetup
	}
	return server, nil
}
