package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"strconv"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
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
	if err := validateProviderWrite("", record, false); err != nil {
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
		originalPreset := record.PresetID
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
		if err := validateProviderWrite(originalPreset, record, credentialChanged); err != nil {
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

// DeleteProviders 在同一事务内校验版本并级联删除服务商及其模型。
func (s *Service) DeleteProviders(ctx context.Context, input agent_req.DeleteBatchRequest) error {
	items, err := input.SortedItems()
	if err != nil {
		return err
	}
	err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		providerIDs := make([]int64, 0, len(items))
		for _, item := range items {
			record, err := tx.AgentModelProvider.Lock(ctx, item.ID)
			if err != nil {
				return err
			}
			if record.Version != item.Version {
				return agent_domain.ErrConflict
			}
			providerIDs = append(providerIDs, item.ID)
		}
		// 模型新增和迁移同样先锁服务商，锁齐后再级联删除以免留下孤儿模型。
		if err := tx.AgentModel.DeleteByProviders(ctx, providerIDs); err != nil {
			return err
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

// TestProvider 测试当前表单配置，不保存配置或签发模型验证凭据。
func (s *Service) TestProvider(ctx context.Context, input agent_req.TestProviderRequest) (agent_resp.TestResponse, error) {
	var response agent_resp.TestResponse
	if err := ctx.Err(); err != nil {
		return response, err
	}
	if (input.ID == nil) != (input.Version == nil) {
		return response, agent_domain.ErrInvalid
	}
	if input.ID != nil && (*input.ID <= 0 || *input.Version <= 0) {
		return response, agent_domain.ErrInvalid
	}
	if s.runtime == nil {
		return response, agent_domain.ErrUnavailable
	}

	config, err := jsonconfig.Marshal(input.Config)
	if err != nil {
		return response, err
	}

	var record repository.AgentModelProvider
	snapshot := agent_dto.ProviderSnapshot{
		Protocol: jsonconfig.String(input.Config, "defaultProtocol"),
		Config:   config,
	}

	// 已保存的供应商需要核验版本；草稿跳过数据库查询。
	if input.ID != nil {
		if s.repository == nil {
			return response, agent_domain.ErrUnavailable
		}
		record, err = s.repository.AgentModelProvider.Get(ctx, *input.ID)
		if err != nil {
			return response, err
		}
		if record.Version != *input.Version {
			return response, agent_domain.ErrConflict
		}
		if record.ConfigRevision <= 0 ||
			record.ConfigRevision > math.MaxInt32 {
			return response, agent_domain.ErrUnavailable
		}

		snapshot.ProviderID = strconv.FormatInt(record.ID, 10)
		snapshot.ConfigRevision = int32(record.ConfigRevision)
	}

	isCodex := snapshot.Protocol == agent_domain.CodexProtocol
	if isCodex || record.PresetID == agent_domain.CodexPreset {
		if err := validateCredential(input.Credential); err != nil {
			return response, err
		}
		savedConfig, e := agent_domain.ProviderExecutionConfig(record.Config)
		if e != nil {
			return response, agent_domain.ErrInvalid
		}
		testedConfig, e := agent_domain.ProviderExecutionConfig(config)
		if e != nil || !isCodex || record.PresetID != agent_domain.CodexPreset ||
			!bytes.Equal(savedConfig, testedConfig) || input.Credential != nil && input.Credential.Operation != "keep" {
			return response, agent_domain.ErrInvalid
		}
		snapshot, err = s.savedProviderSnapshot(ctx, record)
	} else {
		snapshot.Credentials, err = s.providerCredentials(record, input.Credential)
	}
	if err != nil {
		return response, err
	}
	if err := agent_domain.ValidateProvider(
		config,
		len(snapshot.Credentials) > 0,
	); err != nil {
		return response, err
	}
	if len(snapshot.Credentials) == 0 {
		snapshot.Credentials = json.RawMessage(`{}`)
	}

	// 网络调用不持有数据库事务或行锁。
	result, err := s.runtime.TestProvider(ctx, snapshot)
	if cancelErr := ctx.Err(); cancelErr != nil {
		return response, cancelErr
	}
	if err != nil {
		return response, err
	}

	// 测试期间配置发生变化，当前结果不能用于新版本。
	if input.ID != nil {
		current, err := s.repository.AgentModelProvider.Get(ctx, *input.ID)
		if err != nil {
			return response, err
		}
		if current.Version != record.Version {
			return response, agent_domain.ErrConflict
		}
	}

	if err := result.Validate("connection"); err != nil {
		return response, err
	}
	// 只有测试的配置和凭据与已保存记录相同，才能更新列表的连接状态。
	if input.ID != nil {
		savedConfig, err := agent_domain.ProviderExecutionConfig(record.Config)
		if err != nil {
			return response, err
		}
		testedConfig, err := agent_domain.ProviderExecutionConfig(config)
		if err != nil {
			return response, err
		}
		savedCredentials := snapshot.Credentials
		if !isCodex {
			savedCredentials, err = s.providerCredentials(record, nil)
			if err != nil {
				return response, err
			}
			if len(savedCredentials) == 0 {
				savedCredentials = json.RawMessage(`{}`)
			}
		}
		if bytes.Equal(savedConfig, testedConfig) && bytes.Equal(savedCredentials, snapshot.Credentials) {
			testedAt, err := time.Parse(time.RFC3339Nano, result.Checks[0].TestedAt)
			if err != nil {
				return response, agent_domain.ErrUnavailable
			}
			err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
				current, err := tx.AgentModelProvider.Lock(ctx, record.ID)
				if err != nil {
					return err
				}
				if current.Version != record.Version {
					return agent_domain.ErrConflict
				}
				var previous struct {
					Checks map[string]modelCheck `json:"checks"`
				}
				if json.Unmarshal(current.Validation, &previous) == nil && previous.Checks["connection"].TestedAt.After(testedAt) {
					return agent_domain.ErrConflict
				}
				validation, err := json.Marshal(struct {
					ProviderRevision int                   `json:"providerRevision"`
					AdapterRevision  string                `json:"adapterRevision"`
					Checks           map[string]modelCheck `json:"checks"`
				}{record.ConfigRevision, result.AdapterRevision, map[string]modelCheck{"connection": {Status: result.Checks[0].Status, TestedAt: testedAt}}})
				if err != nil {
					return err
				}
				return tx.AgentModelProvider.RecordValidation(ctx, record.ID, record.Version, validation)
			})
			if err != nil {
				return response, err
			}
		}
	}
	response.AdapterRevision = result.AdapterRevision
	response.Checks = make(
		[]agent_resp.TestCheckResponse,
		0,
		len(result.Checks),
	)
	for _, check := range result.Checks {
		response.Checks = append(response.Checks, agent_resp.TestCheckResponse{
			Name:      check.Name,
			Status:    check.Status,
			TestedAt:  check.TestedAt,
			ErrorCode: check.ErrorCode,
			Message:   check.Message,
		})
	}
	return response, nil
}

// ListCatalog 按已保存连接获取模型，并检查查询期间配置是否变化。
func (s *Service) ListCatalog(ctx context.Context, providerID int64) ([]agent_resp.CatalogModelResponse, error) {
	if providerID <= 0 {
		return nil, agent_domain.ErrInvalid
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if s.repository == nil || s.runtime == nil {
		return nil, agent_domain.ErrUnavailable
	}
	record, err := s.repository.AgentModelProvider.Get(ctx, providerID)
	if err != nil {
		return nil, err
	}
	snapshot, err := s.savedProviderSnapshot(ctx, record)
	if err != nil {
		return nil, err
	}
	models, err := s.runtime.ListModels(ctx, snapshot)
	if cancelErr := ctx.Err(); cancelErr != nil {
		return nil, cancelErr
	}
	if err != nil {
		return nil, err
	}
	current, err := s.repository.AgentModelProvider.Get(ctx, providerID)
	if err != nil {
		return nil, err
	}
	if current.ConfigRevision != record.ConfigRevision {
		return nil, agent_domain.ErrConflict
	}
	return validatedCatalog(models)
}

// validatedCatalog 统一检查服务商返回和 Redis 读取的模型目录。
func validatedCatalog(models []agent_dto.CatalogModel) ([]agent_resp.CatalogModelResponse, error) {
	if len(models) > 2000 {
		return nil, agent_domain.ErrUnavailable
	}
	result := make([]agent_resp.CatalogModelResponse, 0, len(models))
	seen := make(map[string]bool)
	for _, model := range models {
		if seen[model.ModelID] || agent_domain.ValidateModel(model.ModelID, model.Name, model.Config) != nil {
			return nil, agent_domain.ErrUnavailable
		}
		seen[model.ModelID] = true
		result = append(result, agent_resp.CatalogModelResponse{ModelID: model.ModelID, Name: model.Name, Config: model.Config})
	}
	return result, nil
}
