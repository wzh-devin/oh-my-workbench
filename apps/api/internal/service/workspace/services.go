package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"
)

const (
	ServicePause   = "pause"
	ServiceResume  = "resume"
	ServiceRestart = "restart"
	ServiceKill    = "kill"
)

var serviceClient = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// ServiceRequest identifies a workspace-scoped operation on an executor-owned service.
type ServiceRequest struct {
	ID        string
	Action    string
	SessionID string
	Query     string
}

// Services proxies only named service operations to the active sandbox resolved from this workspace.
func (s *Service) Services(ctx context.Context, workspaceID int64, operation ServiceRequest) (json.RawMessage, int, error) {
	workspace, err := s.store.AgentWorkspace.Get(ctx, workspaceID)
	if err != nil {
		return nil, 0, err
	}
	if s.sandbox == nil {
		return nil, http.StatusServiceUnavailable, nil
	}
	endpoint, active := s.sandbox.Active(strconv.FormatInt(workspace.ID, 10))
	if !active || workspace.ArchivedAt != nil {
		if operation.ID == "" {
			return json.RawMessage(`{"jobs":[]}`), http.StatusOK, nil
		}
		return nil, http.StatusNotFound, nil
	}

	method, path := http.MethodGet, "/services"
	if operation.ID != "" {
		path += "/" + operation.ID
		switch operation.Action {
		case ServiceKill:
			method = http.MethodDelete
		case ServicePause, ServiceResume, ServiceRestart:
			method = http.MethodPost
			path += "/" + operation.Action
		default:
			path += "?" + operation.Query
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, method, endpoint.BaseURL+path, nil)
	if err != nil {
		return nil, http.StatusBadGateway, err
	}
	request.Header.Set("Authorization", "Bearer "+endpoint.Token)
	result, err := serviceClient.Do(request)
	if err != nil {
		return nil, http.StatusBadGateway, err
	}
	defer result.Body.Close()
	var envelope struct {
		Code int             `json:"code"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(result.Body, 512<<10)).Decode(&envelope); err != nil {
		if result.StatusCode == http.StatusNotFound {
			return nil, http.StatusNotImplemented, nil
		}
		return nil, http.StatusBadGateway, fmt.Errorf("decode sandbox service response: %w", err)
	}
	if result.StatusCode == http.StatusOK && (envelope.Code != 0 || len(envelope.Data) == 0) {
		return nil, http.StatusBadGateway, fmt.Errorf("invalid sandbox service response")
	}
	if result.StatusCode == http.StatusOK && operation.ID == "" && operation.SessionID != "" {
		filtered, err := filterServicesBySession(envelope.Data, operation.SessionID)
		if err != nil {
			return nil, http.StatusBadGateway, fmt.Errorf("filter sandbox services: %w", err)
		}
		return filtered, result.StatusCode, nil
	}
	return envelope.Data, result.StatusCode, nil
}

// filterServicesBySession keeps only services launched by the requested session.
func filterServicesBySession(raw json.RawMessage, sessionID string) (json.RawMessage, error) {
	var payload struct {
		Jobs []json.RawMessage `json:"jobs"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, err
	}
	matched := make([]json.RawMessage, 0, len(payload.Jobs))
	for _, entry := range payload.Jobs {
		var meta struct {
			SessionID string `json:"sessionId"`
		}
		if err := json.Unmarshal(entry, &meta); err != nil {
			return nil, err
		}
		if meta.SessionID == sessionID {
			matched = append(matched, entry)
		}
	}
	return json.Marshal(struct {
		Jobs []json.RawMessage `json:"jobs"`
	}{Jobs: matched})
}
