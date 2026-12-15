package agent

import (
	"context"
	"encoding/json"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

type modelPreference struct {
	DefaultModelID *int64 `json:"defaultModelId,string"`
}

func (s *Service) GetPreferences(ctx context.Context) (agent_resp.PreferencesResponse, error) {
	record, err := s.repository.SystemSetting.Get(ctx, 0, agent_domain.PreferencesKey)
	if err != nil {
		return agent_resp.PreferencesResponse{}, err
	}
	var preference modelPreference
	if record.ID != 0 {
		if err := json.Unmarshal(record.Value, &preference); err != nil {
			return agent_resp.PreferencesResponse{}, err
		}
	}
	return agent_resp.PreferencesResponse{DefaultModelID: preference.DefaultModelID, Version: record.Version}, nil
}

// 偏好引用已保存记录，不把选择默认模型等同于通过实际模型测试。
func (s *Service) SavePreferences(ctx context.Context, input agent_req.SavePreferencesRequest) (agent_resp.PreferencesResponse, error) {
	if input.Version < 0 || (input.DefaultModelID != nil && *input.DefaultModelID <= 0) {
		return agent_resp.PreferencesResponse{}, agent_domain.ErrInvalid
	}
	var original repository.AgentModel
	if input.DefaultModelID != nil {
		var err error
		original, err = s.repository.AgentModel.Get(ctx, *input.DefaultModelID)
		if err != nil {
			return agent_resp.PreferencesResponse{}, err
		}
	}
	var result agent_resp.PreferencesResponse
	err := s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		if input.DefaultModelID != nil {
			if _, err := tx.AgentModelProvider.Lock(ctx, original.ProviderID); err != nil {
				return err
			}
			current, err := tx.AgentModel.Lock(ctx, original.ID)
			if err != nil {
				return err
			}
			if current.ProviderID != original.ProviderID {
				return agent_domain.ErrConflict
			}
		}
		value, err := json.Marshal(modelPreference{DefaultModelID: input.DefaultModelID})
		if err != nil {
			return err
		}
		record, err := tx.SystemSetting.SaveSystemValue(ctx, agent_domain.PreferencesKey, value, input.Version)
		if err != nil {
			return err
		}
		result = agent_resp.PreferencesResponse{DefaultModelID: input.DefaultModelID, Version: record.Version}
		return nil
	})
	return result, err
}
