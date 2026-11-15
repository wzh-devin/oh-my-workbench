package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
	"github.com/devin/oh-my-workbench/api/internal/shared/validation"
)

func providerDetail(record repository.AgentModelProvider) agent_resp.ProviderDetailResponse {
	return agent_resp.ProviderDetailResponse{
		ProviderResponse: mapping.Provider(record), Config: record.Config, Validation: record.Validation,
	}
}

func (s *Service) ListProviders(ctx context.Context) ([]agent_resp.ProviderResponse, error) {
	records, err := s.repository.AgentModelProvider.List(ctx)
	if err != nil {
		return nil, err
	}
	return mapping.Providers(records), nil
}

func (s *Service) GetProvider(ctx context.Context, id int64) (agent_resp.ProviderDetailResponse, error) {
	if id <= 0 {
		return agent_resp.ProviderDetailResponse{}, agent_domain.ErrInvalid
	}
	record, err := s.repository.AgentModelProvider.Get(ctx, id)
	if err != nil {
		return agent_resp.ProviderDetailResponse{}, err
	}
	return providerDetail(record), nil
}

func (s *Service) SaveProvider(ctx context.Context, input agent_req.SaveProviderRequest) (agent_resp.ProviderDetailResponse, error) {
	if !validation.ValidText(input.Name, 100) || !validation.ValidText(input.PresetID, 64) {
		return agent_resp.ProviderDetailResponse{}, agent_domain.ErrInvalid
	}
	record := repository.InitAgentModelProvider()
	record.Name, record.PresetID = strings.TrimSpace(input.Name), strings.TrimSpace(input.PresetID)
	if input.Enabled != nil {
		record.Enabled = *input.Enabled
	}
	var err error
	record.Config, err = jsonconfig.Marshal(input.Config)
	if err != nil {
		return agent_resp.ProviderDetailResponse{}, err
	}
	record.CredentialCiphertext, _, err = s.applyCredential(record.ID, nil, input.Credential)
	if err != nil {
		return agent_resp.ProviderDetailResponse{}, err
	}
	if err := agent_domain.ValidateProvider(record.Config, len(record.CredentialCiphertext) > 0); err != nil {
		return agent_resp.ProviderDetailResponse{}, err
	}
	if err := s.repository.AgentModelProvider.Create(ctx, &record); err != nil {
		return agent_resp.ProviderDetailResponse{}, err
	}
	return providerDetail(record), nil
}

func (s *Service) UpdateProvider(ctx context.Context, input agent_req.UpdateProviderRequest) (agent_resp.ProviderDetailResponse, error) {
	if input.ID <= 0 || input.Version <= 0 || input.Patch == nil {
		return agent_resp.ProviderDetailResponse{}, agent_domain.ErrInvalid
	}
	var result repository.AgentModelProvider
	err := s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentModelProvider.Lock(ctx, input.ID)
		if err != nil {
			return err
		}
		if record.Version != input.Version {
			return agent_domain.ErrConflict
		}
		before, err := agent_domain.ProviderExecutionConfig(record.Config)
		if err != nil {
			return err
		}
		patch := input.Patch
		if patch.Name != nil {
			record.Name = strings.TrimSpace(*patch.Name)
		}
		if patch.PresetID != nil {
			record.PresetID = strings.TrimSpace(*patch.PresetID)
		}
		if patch.Enabled != nil {
			record.Enabled = *patch.Enabled
		}
		if !validation.ValidText(record.Name, 100) || !validation.ValidText(record.PresetID, 64) {
			return agent_domain.ErrInvalid
		}
		record.Config, err = jsonconfig.Merge(record.Config, patch.Config)
		if err != nil {
			return err
		}
		var credentialChanged bool
		record.CredentialCiphertext, credentialChanged, err = s.applyCredential(record.ID, record.CredentialCiphertext, input.Credential)
		if err != nil {
			return err
		}
		if err := agent_domain.ValidateProvider(record.Config, len(record.CredentialCiphertext) > 0); err != nil {
			return err
		}
		after, err := agent_domain.ProviderExecutionConfig(record.Config)
		if err != nil {
			return err
		}
		if credentialChanged || !bytes.Equal(before, after) {
			record.ConfigRevision++
			record.Validation = json.RawMessage(`{}`)
		}
		record.Version++
		record.UpdatedAt = time.Now().UTC()
		if err := tx.AgentModelProvider.Update(ctx, record, input.Version); err != nil {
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

func (s *Service) DeleteProviders(ctx context.Context, input agent_req.DeleteBatchRequest) error {
	items, err := input.SortedItems()
	if err != nil {
		return err
	}
	err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		for _, item := range items {
			record, err := tx.AgentModelProvider.Lock(ctx, item.ID)
			if err != nil {
				return err
			}
			if record.Version != item.Version {
				return agent_domain.ErrConflict
			}
			exists, err := tx.AgentModel.HasProvider(ctx, item.ID)
			if err != nil {
				return err
			}
			if exists {
				return agent_domain.ErrConflict
			}
		}
		for _, item := range items {
			if err := tx.AgentModelProvider.Delete(ctx, item.ID, item.Version); err != nil {
				return err
			}
		}
		return nil
	})
	return err
}

// 以下两个入口保留现状，后续单独实现真实供应商调用。
func (s *Service) TestProvider(ctx context.Context, input agent_req.TestProviderRequest) (agent_resp.ProbeResponse, error) {
	return agent_resp.ProbeResponse{}, agent_domain.ErrNotImplemented
}

func (s *Service) ListCatalog(ctx context.Context, providerID int64) ([]agent_resp.CatalogModelResponse, error) {
	return nil, agent_domain.ErrNotImplemented
}
