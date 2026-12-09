package agent

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"strings"
	"sync"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/platform/codexauth"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/validation"
)

type codexLoginFlows struct {
	mu      sync.Mutex
	pending map[string]*codexLoginFlow
}

type codexLoginFlow struct {
	owner     int64
	input     agent_req.StartCodexLoginRequest
	device    codexauth.Device
	expiresAt time.Time

	mu       sync.Mutex
	nextPoll time.Time
	tokens   *codexauth.Credentials
	provider *agent_resp.ProviderDetailResponse
}

// StartCodexLogin prepares a short-lived authorization tied to the signed-in user and provider version.
func (s *Service) StartCodexLogin(ctx context.Context, owner int64, input agent_req.StartCodexLoginRequest) (agent_resp.CodexDeviceResponse, error) {
	var response agent_resp.CodexDeviceResponse
	if s.repository == nil || s.cipher == nil {
		return response, agent_domain.ErrUnavailable
	}
	if (input.ID == nil) != (input.Version == nil) || !validation.ValidText(input.Name, 100) {
		return response, agent_domain.ErrInvalid
	}
	input.Name = strings.TrimSpace(input.Name)
	if input.ID != nil {
		record, err := s.repository.AgentModelProvider.Get(ctx, *input.ID)
		if err != nil {
			return response, err
		}
		if record.PresetID != agent_domain.CodexPreset || record.Version != *input.Version {
			return response, agent_domain.ErrConflict
		}
	} else {
		exists, err := s.repository.AgentModelProvider.NameExists(ctx, input.Name, 0)
		if err != nil {
			return response, err
		}
		if exists {
			return response, agent_domain.ErrProviderNameExists
		}
	}

	device, err := codexauth.Start(ctx)
	if err != nil {
		return response, err
	}
	now := time.Now()
	flow := &codexLoginFlow{
		owner: owner, input: input, device: device,
		expiresAt: now.Add(codexauth.DeviceLifetime), nextPoll: now.Add(device.Interval),
	}
	id := rand.Text()
	s.codexLogins.mu.Lock()
	defer s.codexLogins.mu.Unlock()
	if len(s.codexLogins.pending) >= 32 {
		return response, agent_domain.ErrCodexUnavailable
	}
	if s.codexLogins.pending == nil {
		s.codexLogins.pending = make(map[string]*codexLoginFlow)
	}
	s.codexLogins.pending[id] = flow
	time.AfterFunc(codexauth.DeviceLifetime, func() {
		s.codexLogins.mu.Lock()
		delete(s.codexLogins.pending, id)
		s.codexLogins.mu.Unlock()
	})
	return agent_resp.CodexDeviceResponse{
		FlowID: id, UserCode: device.UserCode, VerificationURL: codexauth.VerificationURL,
		PollAfterMs: device.Interval.Milliseconds(),
	}, nil
}

// PollCodexLogin respects the upstream rate and makes completion safe to retry.
func (s *Service) PollCodexLogin(ctx context.Context, owner int64, id string) (agent_resp.CodexLoginResponse, error) {
	var response agent_resp.CodexLoginResponse
	s.codexLogins.mu.Lock()
	flow := s.codexLogins.pending[id]
	s.codexLogins.mu.Unlock()
	if flow == nil || flow.owner != owner {
		return response, agent_domain.ErrCodexDeviceExpired
	}
	flow.mu.Lock()
	defer flow.mu.Unlock()
	if flow.provider != nil && time.Now().Before(flow.expiresAt) {
		return agent_resp.CodexLoginResponse{Provider: flow.provider}, nil
	}
	if !time.Now().Before(flow.expiresAt) {
		s.codexLogins.mu.Lock()
		delete(s.codexLogins.pending, id)
		s.codexLogins.mu.Unlock()
		return response, agent_domain.ErrCodexDeviceExpired
	}
	if flow.tokens == nil {
		if wait := time.Until(flow.nextPoll); wait > 0 {
			return agent_resp.CodexLoginResponse{PollAfterMs: max(1, wait.Milliseconds())}, nil
		}
		tokens, err := codexauth.Poll(ctx, flow.device)
		flow.nextPoll = time.Now().Add(flow.device.Interval)
		if err != nil {
			return response, err
		}
		if tokens == nil {
			return agent_resp.CodexLoginResponse{PollAfterMs: flow.device.Interval.Milliseconds()}, nil
		}
		flow.tokens = tokens
	}
	provider, err := s.saveCodexLogin(ctx, flow.input, *flow.tokens)
	if err != nil {
		return response, err
	}
	flow.tokens, flow.provider = nil, &provider
	flow.device = codexauth.Device{}
	return agent_resp.CodexLoginResponse{Provider: flow.provider}, nil
}

// saveCodexLogin changes the model verification revision only when a user authorizes an account.
func (s *Service) saveCodexLogin(ctx context.Context, input agent_req.StartCodexLoginRequest, tokens codexauth.Credentials) (agent_resp.ProviderDetailResponse, error) {
	var result repository.AgentModelProvider
	if input.ID == nil {
		result = repository.InitAgentModelProvider()
		result.PresetID, result.Name = agent_domain.CodexPreset, input.Name
		result.Config, _ = json.Marshal(map[string]any{
			"baseUrl": agent_domain.CodexBaseURL, "defaultProtocol": agent_domain.CodexProtocol,
			"authType": agent_domain.CodexAuthType, "timeoutMs": 60000,
		})
		encrypted, err := s.encryptCodexCredentials(result.ID, tokens)
		if err != nil {
			return agent_resp.ProviderDetailResponse{}, err
		}
		result.CredentialCiphertext = encrypted
		if err := s.repository.AgentModelProvider.Create(ctx, &result); err != nil {
			return agent_resp.ProviderDetailResponse{}, err
		}
		return providerDetail(result), nil
	}
	err := s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentModelProvider.Lock(ctx, *input.ID)
		if err != nil {
			return err
		}
		if record.PresetID != agent_domain.CodexPreset || record.Version != *input.Version {
			return agent_domain.ErrConflict
		}
		record.CredentialCiphertext, err = s.encryptCodexCredentials(record.ID, tokens)
		if err != nil {
			return err
		}
		record.Version++
		record.ConfigRevision++
		record.Validation = json.RawMessage(`{}`)
		record.UpdatedAt = time.Now().UTC()
		if err := tx.AgentModelProvider.Update(ctx, record, *input.Version); err != nil {
			return err
		}
		result = record
		return nil
	})
	if err != nil {
		return agent_resp.ProviderDetailResponse{}, err
	}
	return providerDetail(result), nil
}
