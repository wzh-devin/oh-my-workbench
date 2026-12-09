package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"strconv"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/platform/codexauth"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
)

const codexRefreshWindow = 2 * time.Minute

// validateProviderWrite protects the OAuth binding from the API-key CRUD endpoints.
func validateProviderWrite(originalPreset string, record repository.AgentModelProvider, replacesCredential bool) error {
	config, err := jsonconfig.Parse(record.Config)
	if err != nil {
		return err
	}
	codex := record.PresetID == agent_domain.CodexPreset
	if codex != (originalPreset == agent_domain.CodexPreset) ||
		codex != (jsonconfig.String(config, "authType") == agent_domain.CodexAuthType) ||
		codex && replacesCredential {
		return agent_domain.ErrInvalid
	}
	return agent_domain.ValidateProvider(record.Config, len(record.CredentialCiphertext) > 0)
}

func (s *Service) encryptCodexCredentials(id int64, credentials codexauth.Credentials) ([]byte, error) {
	raw, err := json.Marshal(credentials)
	if err != nil {
		return nil, agent_domain.ErrUnavailable
	}
	return credentialkey.Encrypt(s.cipher, raw, agent_domain.CredentialAAD(id))
}

func (s *Service) readCodexCredentials(record repository.AgentModelProvider) (codexauth.Credentials, error) {
	var tokens codexauth.Credentials
	raw, err := s.providerCredentials(record, nil)
	if err != nil {
		return tokens, err
	}
	if json.Unmarshal(raw, &tokens) != nil || tokens.AccessToken == "" || tokens.RefreshToken == "" || tokens.ExpiresAt.IsZero() {
		return tokens, agent_domain.ErrCodexReauth
	}
	return tokens, nil
}

// codexRuntimeCredentials sends only a short-lived access token to the Runtime.
func (s *Service) codexRuntimeCredentials(ctx context.Context, record repository.AgentModelProvider) (json.RawMessage, error) {
	tokens, err := s.readCodexCredentials(record)
	if err != nil {
		return nil, err
	}
	if time.Until(tokens.ExpiresAt) <= codexRefreshWindow {
		// Once refresh starts, finish saving a potentially rotated token pair even
		// if the caller disconnects, while bounding how long the operation can take.
		result := s.codexRefresh.DoChan(strconv.FormatInt(record.ID, 10), func() (any, error) {
			refreshCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
			defer cancel()
			return s.refreshCodexCredentials(refreshCtx, record)
		})
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case refreshed := <-result:
			if refreshed.Err != nil {
				return nil, refreshed.Err
			}
			current := refreshed.Val.(codexRefreshResult)
			if current.revision != record.ConfigRevision && !bytes.Equal(current.previous, record.CredentialCiphertext) {
				return nil, agent_domain.ErrConflict
			}
			tokens = current.tokens
		}
	}
	return json.Marshal(map[string]string{"accessToken": tokens.AccessToken})
}

type codexRefreshResult struct {
	revision int
	previous []byte
	tokens   codexauth.Credentials
}

// refreshCodexCredentials re-reads the saved token and persists renewal without changing edit or model versions.
func (s *Service) refreshCodexCredentials(ctx context.Context, record repository.AgentModelProvider) (codexRefreshResult, error) {
	var result codexRefreshResult
	current, err := s.repository.AgentModelProvider.Get(ctx, record.ID)
	if err != nil {
		return result, err
	}
	if current.ConfigRevision != record.ConfigRevision && !bytes.Equal(current.CredentialCiphertext, record.CredentialCiphertext) {
		return result, agent_domain.ErrConflict
	}
	tokens, err := s.readCodexCredentials(current)
	if err != nil {
		return result, err
	}
	if time.Until(tokens.ExpiresAt) <= codexRefreshWindow {
		refreshed, err := codexauth.Refresh(ctx, tokens.RefreshToken)
		if err != nil {
			return result, err
		}
		encrypted, err := s.encryptCodexCredentials(current.ID, *refreshed)
		if err != nil {
			return result, err
		}
		if err := s.repository.AgentModelProvider.RotateCredential(ctx, current.ID, current.CredentialCiphertext, encrypted); err != nil {
			return result, err
		}
		tokens = *refreshed
	}
	return codexRefreshResult{revision: current.ConfigRevision, previous: current.CredentialCiphertext, tokens: tokens}, nil
}
