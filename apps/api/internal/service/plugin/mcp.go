package plugin

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/platform/outbound"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
)

// MCP limits. Discovery is bounded so a hostile server cannot exhaust memory or time.
const (
	mcpProbeTimeout   = 15 * time.Second
	mcpCallTimeout    = 60 * time.Second
	maxMCPTools       = 200
	maxMCPPages       = 20
	maxToolSchemaSize = 32 << 10
)

var toolSlugPattern = regexp.MustCompile(`[^a-z0-9]+`)

// credentialAAD binds a secret to its connection and endpoint, so a copied ciphertext fails for any other target.
func credentialAAD(connectionID int64, endpoint string) []byte {
	return []byte("plugin-mcp:" + strconv.FormatInt(connectionID, 10) + ":" + endpoint)
}

// decodeTools reads the stored tool list.
func decodeTools(raw json.RawMessage) ([]plugin_domain.Tool, error) {
	var tools []plugin_domain.Tool
	if err := json.Unmarshal(raw, &tools); err != nil {
		return nil, fmt.Errorf("plugin: corrupt tool list: %w", err)
	}
	return tools, nil
}

// connectionFor loads a connection together with its owning install.
func (s *Service) connectionFor(ctx context.Context, id int64) (repository.AgentMCPConnection, repository.AgentPluginInstall, error) {
	record, err := s.repository.AgentMCPConnection.Connection(ctx, id)
	if err != nil {
		return record, repository.AgentPluginInstall{}, err
	}
	install, err := s.repository.AgentPluginInstall.Install(ctx, record.InstallID)
	return record, install, err
}

// ConfigureConnection sets or clears the secret. Only manual connections may move to another URL; moving drops
// the secret and all grants because they were approved for the old endpoint.
func (s *Service) ConfigureConnection(ctx context.Context, id int64, input agent_req.PluginConnectionRequest) (agent_resp.PluginInstallResponse, error) {
	record, install, err := s.connectionFor(ctx, id)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	if record.Version != input.Version {
		return agent_resp.PluginInstallResponse{}, plugin_domain.ErrConflict
	}
	if input.URL != "" && input.URL != record.URL {
		if install.Kind != plugin_domain.InstallConnection {
			return agent_resp.PluginInstallResponse{}, fmt.Errorf("%w: 插件包内的服务地址只能随版本更新改变", plugin_domain.ErrInvalid)
		}
		target, err := url.Parse(input.URL)
		if err != nil || target.Scheme != "https" || target.Host == "" || target.User != nil {
			return agent_resp.PluginInstallResponse{}, fmt.Errorf("%w: 服务地址必须是 HTTPS 地址", plugin_domain.ErrInvalid)
		}
		record.URL, record.Credential, record.Tools, record.Revision = target.String(), nil, json.RawMessage("[]"), record.Revision+1
		record.Status, record.LastError, record.CheckedAt = plugin_domain.ConnectionUntested, "", nil
	}
	switch input.Credential.Action {
	case "set":
		if record.Auth != plugin_domain.AuthBearer {
			return agent_resp.PluginInstallResponse{}, fmt.Errorf("%w: 该服务不使用 Bearer 凭据", plugin_domain.ErrInvalid)
		}
		value := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(input.Credential.Value), "Bearer "))
		if value == "" || strings.ContainsAny(value, "\r\n") {
			return agent_resp.PluginInstallResponse{}, plugin_domain.ErrCredential
		}
		if record.Credential, err = credentialkey.Encrypt(s.cipher, []byte(value), credentialAAD(record.ID, record.URL)); err != nil {
			return agent_resp.PluginInstallResponse{}, err
		}
		record.Revision++
	case "clear":
		record.Credential = nil
		record.Revision++
	}
	record.UpdatedAt = time.Now()
	if err := s.repository.AgentMCPConnection.UpdateConnection(ctx, &record); err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	return s.InstallDetail(ctx, install.ID)
}

// DisconnectConnection forgets the secret, tools and grants. Revoking a token at the provider stays with the user.
func (s *Service) DisconnectConnection(ctx context.Context, id int64, version int) (agent_resp.PluginInstallResponse, error) {
	record, install, err := s.connectionFor(ctx, id)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	if record.Version != version {
		return agent_resp.PluginInstallResponse{}, plugin_domain.ErrConflict
	}
	record.Credential, record.Tools, record.Status, record.LastError, record.CheckedAt = nil, json.RawMessage("[]"), plugin_domain.ConnectionUntested, "", nil
	record.Revision++
	record.UpdatedAt = time.Now()
	if err := s.repository.AgentMCPConnection.UpdateConnection(ctx, &record); err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	return s.InstallDetail(ctx, install.ID)
}

// bearerTransport adds the secret only to requests for the connection's own origin.
type bearerTransport struct {
	next   http.RoundTripper
	origin string
	token  string
}

// RoundTrip sets Authorization on same-origin requests and never on any other.
func (t bearerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if t.token != "" && req.URL.Scheme+"://"+req.URL.Host == t.origin {
		req = req.Clone(req.Context())
		req.Header.Set("Authorization", "Bearer "+t.token)
	}
	return t.next.RoundTrip(req)
}

// session opens an MCP session for one connection. Redirects are refused outright so a secret never follows one.
func (s *Service) session(ctx context.Context, userID int64, record repository.AgentMCPConnection) (*mcp.ClientSession, error) {
	target, err := url.Parse(record.URL)
	if err != nil || target.Scheme != "https" {
		return nil, plugin_domain.ErrInvalid
	}
	token := ""
	if record.Auth == plugin_domain.AuthBearer {
		if len(record.Credential) == 0 {
			return nil, plugin_domain.ErrCredential
		}
		plain, err := credentialkey.Decrypt(s.cipher, record.Credential, credentialAAD(record.ID, record.URL))
		if err != nil {
			return nil, plugin_domain.ErrCredential
		}
		token = string(plain)
	}
	base, err := s.httpClient(ctx, userID)
	if err != nil {
		return nil, err
	}
	client := &http.Client{
		Transport:     bearerTransport{next: base.Transport, origin: target.Scheme + "://" + target.Host, token: token},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	transport := &mcp.StreamableClientTransport{Endpoint: record.URL, HTTPClient: client, MaxRetries: -1, DisableStandaloneSSE: true}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "oh-my-workbench", Version: "1"}, nil).Connect(ctx, transport, nil)
	if err != nil {
		return nil, connectionError(err)
	}
	return session, nil
}

// connectionError keeps transport details out of stored and displayed errors.
func connectionError(err error) error {
	switch {
	case errors.Is(err, outbound.ErrBlockedAddress):
		return plugin_domain.ErrBlockedAddress
	case errors.Is(err, context.DeadlineExceeded):
		return fmt.Errorf("%w: 连接超时", plugin_domain.ErrConnection)
	case strings.Contains(err.Error(), "401") || strings.Contains(err.Error(), "403"):
		return fmt.Errorf("%w: 服务拒绝了凭据", plugin_domain.ErrConnection)
	default:
		return plugin_domain.ErrConnection
	}
}

// fingerprint hashes everything the model and the approval rely on: name, description, schemas and annotations.
func fingerprint(tool *mcp.Tool) string {
	data, _ := json.Marshal(map[string]any{"name": tool.Name, "title": tool.Title, "description": tool.Description, "input": tool.InputSchema, "output": tool.OutputSchema, "annotations": tool.Annotations})
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// TestConnection discovers the server's tools. Grants survive only for tools whose definition is unchanged.
func (s *Service) TestConnection(ctx context.Context, userID, id int64) (agent_resp.PluginInstallResponse, error) {
	record, install, err := s.connectionFor(ctx, id)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	previous, err := decodeTools(record.Tools)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	probe, cancel := context.WithTimeout(ctx, mcpProbeTimeout)
	defer cancel()
	tools, probeErr := s.discover(probe, userID, record)
	now := time.Now()
	record.CheckedAt, record.UpdatedAt = &now, now
	if probeErr != nil {
		record.Status, record.LastError = plugin_domain.ConnectionFailed, probeErr.Error()
	} else {
		for i := range tools {
			if old := slices.IndexFunc(previous, func(t plugin_domain.Tool) bool { return t.Name == tools[i].Name }); old >= 0 {
				tools[i].Grant, tools[i].GrantedFingerprint = previous[old].Grant, previous[old].GrantedFingerprint
			}
		}
		if record.Tools, err = json.Marshal(tools); err != nil {
			return agent_resp.PluginInstallResponse{}, err
		}
		record.Status, record.LastError = plugin_domain.ConnectionReady, ""
	}
	if err := s.repository.AgentMCPConnection.UpdateConnection(ctx, &record); err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	// A failed probe is a result, recorded on the connection, not a request error.
	return s.InstallDetail(ctx, install.ID)
}

// discover lists tools with pagination limits and assigns each a stable, model-safe slug.
func (s *Service) discover(ctx context.Context, userID int64, record repository.AgentMCPConnection) ([]plugin_domain.Tool, error) {
	session, err := s.session(ctx, userID, record)
	if err != nil {
		return nil, err
	}
	defer session.Close()
	var tools []plugin_domain.Tool
	used := map[string]bool{}
	cursor := ""
	for page := 0; page < maxMCPPages; page++ {
		result, err := session.ListTools(ctx, &mcp.ListToolsParams{Cursor: cursor})
		if err != nil {
			return nil, connectionError(err)
		}
		for _, tool := range result.Tools {
			schema, err := json.Marshal(tool.InputSchema)
			if err != nil || len(schema) > maxToolSchemaSize || tool.Name == "" || slices.ContainsFunc(tools, func(t plugin_domain.Tool) bool { return t.Name == tool.Name }) {
				continue
			}
			base := strings.Trim(toolSlugPattern.ReplaceAllString(strings.ToLower(tool.Name), "_"), "_")
			base = cmpOr(trimText(base, 32), "tool")
			slug := base
			for n := 2; used[slug]; n++ {
				slug = base + "_" + strconv.Itoa(n)
			}
			used[slug] = true
			readOnly := tool.Annotations != nil && tool.Annotations.ReadOnlyHint
			tools = append(tools, plugin_domain.Tool{
				Name: tool.Name, Slug: slug, Title: trimText(tool.Title, 200), Description: trimText(tool.Description, 2000),
				InputSchema: string(schema), ReadOnlyHint: readOnly, Fingerprint: fingerprint(tool),
			})
			if len(tools) >= maxMCPTools {
				return tools, nil
			}
		}
		// A repeated cursor would loop forever; treat it as the end of the list.
		if result.NextCursor == "" || result.NextCursor == cursor {
			return tools, nil
		}
		cursor = result.NextCursor
	}
	return tools, nil
}

// GrantTools sets grants for discovered tools. A grant records the fingerprint the user saw.
func (s *Service) GrantTools(ctx context.Context, id int64, input agent_req.PluginGrantRequest) (agent_resp.PluginInstallResponse, error) {
	record, install, err := s.connectionFor(ctx, id)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	if record.Version != input.Version {
		return agent_resp.PluginInstallResponse{}, plugin_domain.ErrConflict
	}
	tools, err := decodeTools(record.Tools)
	if err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	for name, grant := range input.Tools {
		index := slices.IndexFunc(tools, func(t plugin_domain.Tool) bool { return t.Name == name })
		if index < 0 {
			return agent_resp.PluginInstallResponse{}, plugin_domain.ErrInvalid
		}
		tools[index].Grant, tools[index].GrantedFingerprint = grant, ""
		if grant != plugin_domain.GrantNone {
			tools[index].GrantedFingerprint = tools[index].Fingerprint
		}
	}
	if record.Tools, err = json.Marshal(tools); err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	record.UpdatedAt = time.Now()
	if err := s.repository.AgentMCPConnection.UpdateConnection(ctx, &record); err != nil {
		return agent_resp.PluginInstallResponse{}, err
	}
	return s.InstallDetail(ctx, install.ID)
}

// callTool executes one granted tool. It reloads the connection first, so a grant revoked or a definition
// changed while the user was approving stops the call instead of running the stale version.
func (s *Service) callTool(ctx context.Context, userID, connectionID int64, revision int, name, fingerprintSeen string, args map[string]any) (map[string]any, error) {
	record, err := s.repository.AgentMCPConnection.Connection(ctx, connectionID)
	if err != nil {
		return nil, err
	}
	tools, err := decodeTools(record.Tools)
	if err != nil {
		return nil, err
	}
	index := slices.IndexFunc(tools, func(t plugin_domain.Tool) bool { return t.Name == name })
	if record.Revision != revision || index < 0 || !granted(tools[index]) || tools[index].Fingerprint != fingerprintSeen {
		return nil, errors.New("The tool grant changed. Ask the user to review the connection.")
	}
	call, cancel := context.WithTimeout(ctx, mcpCallTimeout)
	defer cancel()
	session, err := s.session(call, userID, record)
	if err != nil {
		return nil, errors.New("MCP server unavailable. The call was not sent.")
	}
	defer session.Close()
	result, err := session.CallTool(call, &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		// The request may have reached the server, so the outcome is unknown and must not be retried automatically.
		return nil, errors.New("MCP call failed or timed out; the outcome is unknown. Do not retry without asking the user.")
	}
	var texts []string
	for _, content := range result.Content {
		if text, ok := content.(*mcp.TextContent); ok {
			texts = append(texts, text.Text)
		} else {
			texts = append(texts, "[non-text content omitted]")
		}
	}
	out := map[string]any{"isError": result.IsError, "content": strings.Join(texts, "\n")}
	if result.StructuredContent != nil {
		out["structuredContent"] = result.StructuredContent
	}
	return out, nil
}

// compileSchema resolves a tool input schema without a loader, so remote $ref is never fetched.
func compileSchema(raw string) (*jsonschema.Resolved, error) {
	var schema jsonschema.Schema
	if err := json.Unmarshal([]byte(raw), &schema); err != nil {
		return nil, err
	}
	return schema.Resolve(nil)
}
