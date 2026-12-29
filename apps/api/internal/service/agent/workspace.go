package agent

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
	"github.com/devin/oh-my-workbench/api/internal/shared/validation"
)

type workspaceModel struct {
	original  repository.AgentModel
	record    repository.AgentModel
	needsTest bool
	checks    []string
}

// 准备整个草稿，不写数据库。已保存连接的未知配置仍由服务器保留。
func (s *Service) workspaceProvider(ctx context.Context, input agent_req.WorkspaceProviderRequest) (repository.AgentModelProvider, repository.AgentModelProvider, error) {
	var original repository.AgentModelProvider
	if err := ctx.Err(); err != nil {
		return original, original, err
	}
	if s.repository == nil {
		return original, original, agent_domain.ErrUnavailable
	}
	if (input.ID == nil) != (input.Version == nil) || input.ID != nil && (*input.ID <= 0 || *input.Version <= 0) || !validation.ValidText(input.Name, 100) || !validation.ValidText(input.PresetID, 64) {
		return original, original, agent_domain.ErrInvalid
	}
	var err error
	record := repository.InitAgentModelProvider()
	if input.ID != nil {
		original, err = s.repository.AgentModelProvider.Get(ctx, *input.ID)
		if err != nil {
			return original, record, err
		}
		if original.Version != *input.Version {
			return original, record, agent_domain.ErrConflict
		}
		record = original
		record.Version++
	}
	record.Name, record.PresetID = strings.TrimSpace(input.Name), strings.TrimSpace(input.PresetID)
	if input.Enabled != nil {
		record.Enabled = *input.Enabled
	}
	record.Config, err = jsonconfig.Merge(record.Config, input.Config)
	if err != nil {
		return original, record, err
	}
	var credentialChanged bool
	record.CredentialCiphertext, credentialChanged, err = s.applyCredential(record.ID, record.CredentialCiphertext, input.Credential)
	if err != nil {
		return original, record, err
	}
	if err = validateProviderWrite(original.PresetID, record, credentialChanged); err != nil {
		return original, record, err
	}
	if original.ID != 0 {
		before, e := agent_domain.ProviderExecutionConfig(original.Config)
		if e != nil {
			return original, record, e
		}
		after, e := agent_domain.ProviderExecutionConfig(record.Config)
		if e != nil {
			return original, record, e
		}
		if credentialChanged || !bytes.Equal(before, after) {
			record.ConfigRevision++
			record.Validation = json.RawMessage(`{}`)
		}
	}
	record.UpdatedAt = time.Now().UTC()
	return original, record, nil
}

func (s *Service) workspaceModel(ctx context.Context, originalProvider, provider repository.AgentModelProvider, input agent_req.WorkspaceModelRequest) (workspaceModel, error) {
	var result workspaceModel
	if (input.ID == nil) != (input.Version == nil) || input.ID != nil && (*input.ID <= 0 || *input.Version <= 0) || len(input.Checks) > 4 {
		return result, agent_domain.ErrInvalid
	}
	record := repository.NewAgentModel(provider.ID)
	if input.ID != nil {
		original, err := s.repository.AgentModel.Get(ctx, *input.ID)
		if err != nil {
			return result, err
		}
		if original.ProviderID != originalProvider.ID || originalProvider.ID == 0 || original.Version != *input.Version {
			return result, agent_domain.ErrConflict
		}
		result.original = original
		record = original
		record.Version++
	}
	record.ModelID, record.Name = input.ModelID, strings.TrimSpace(input.Name)
	if input.Enabled != nil {
		record.Enabled = *input.Enabled
	}
	var err error
	record.Config, err = jsonconfig.Merge(record.Config, input.Config)
	if err != nil {
		return result, err
	}
	if err = agent_domain.ValidateModel(record.ModelID, record.Name, record.Config); err != nil {
		return result, err
	}
	result.needsTest = input.Verify || result.original.ID == 0 || provider.ConfigRevision != originalProvider.ConfigRevision
	if result.original.ID != 0 {
		before, _, e := modelExecution(originalProvider, result.original)
		if e != nil {
			return result, e
		}
		after, _, e := modelExecution(provider, record)
		if e != nil {
			return result, e
		}
		if record.ModelID != result.original.ModelID || !bytes.Equal(before, after) {
			record.ConfigRevision++
			result.needsTest = true
		}
	}
	seen := map[string]bool{"generation": true}
	result.checks = []string{"generation"}
	for _, check := range input.Checks {
		if check != "generation" && check != "streaming" && check != "tools" && check != "vision" {
			return result, agent_domain.ErrInvalid
		}
		if !seen[check] {
			seen[check] = true
			result.checks = append(result.checks, check)
		}
	}
	record.UpdatedAt = time.Now().UTC()
	result.record = record
	return result, nil
}

func (s *Service) testWorkspaceModel(ctx context.Context, provider repository.AgentModelProvider, model workspaceModel) (agent_resp.TestResponse, json.RawMessage, error) {
	var response agent_resp.TestResponse
	if s.runtime == nil {
		return response, nil, agent_domain.ErrUnavailable
	}
	if model.record.ConfigRevision <= 0 || model.record.ConfigRevision > math.MaxInt32 {
		return response, nil, agent_domain.ErrUnavailable
	}
	snapshot, err := s.savedProviderSnapshot(ctx, provider)
	if err != nil {
		return response, nil, err
	}
	config, revision, err := modelExecution(provider, model.record)
	if err != nil {
		return response, nil, err
	}
	result, err := s.runtime.TestModel(ctx, agent_dto.ModelSnapshot{Provider: snapshot, ModelID: model.record.ModelID, ConfigRevision: int32(model.record.ConfigRevision), Config: config, Checks: model.checks})
	if ctx.Err() != nil {
		return response, nil, ctx.Err()
	}
	if err != nil {
		return response, nil, err
	}
	if err = result.Validate(model.checks...); err != nil {
		return response, nil, err
	}
	if result.AdapterRevision != revision {
		return response, nil, agent_domain.ErrUnavailable
	}
	now := time.Now().UTC()
	checks := make(map[string]modelCheck, len(result.Checks))
	response.AdapterRevision = result.AdapterRevision
	response.Checks = make([]agent_resp.TestCheckResponse, 0, len(result.Checks))
	for _, check := range result.Checks {
		checks[check.Name] = modelCheck{Status: check.Status, TestedAt: now}
		response.Checks = append(response.Checks, agent_resp.TestCheckResponse{Name: check.Name, Status: check.Status, TestedAt: now.Format(time.RFC3339Nano), ErrorCode: check.ErrorCode, Message: check.Message})
	}
	raw, err := json.Marshal(modelValidation{ProviderRevision: provider.ConfigRevision, ModelRevision: model.record.ConfigRevision, AdapterRevision: revision, Checks: checks})
	return response, raw, err
}

const publicOpenRouterCatalogKey = "agent:catalog:openrouter:public:v1"

// ListWorkspaceCatalog 复用已保存连接的目录和官方匿名预览，连接草稿不写入正式缓存。
func (s *Service) ListWorkspaceCatalog(ctx context.Context, input agent_req.WorkspaceProviderRequest, refresh bool) ([]agent_resp.CatalogModelResponse, error) {
	original, provider, err := s.workspaceProvider(ctx, input)
	if err != nil {
		return nil, err
	}
	if s.runtime == nil {
		return nil, agent_domain.ErrUnavailable
	}
	var key string
	// 预览只含地址、协议、认证方式和超时，任何额外字段都不能进入公共缓存。
	if original.ID == 0 && provider.PresetID == agent_domain.OpenRouterPreset &&
		len(input.Config) == 4 && jsonconfig.String(input.Config, "defaultProtocol") == "openai" &&
		jsonconfig.String(input.Config, "baseUrl") == agent_domain.OpenRouterBaseURL &&
		jsonconfig.String(input.Config, "authType") == "none" && string(input.Config["timeoutMs"]) == "60000" {
		key = publicOpenRouterCatalogKey
	} else if original.ID != 0 && provider.ConfigRevision == original.ConfigRevision {
		// 尚未提交的新地址或密钥不能占用下一次保存才会分配的版本号。
		key = providerCatalogKey(original)
	} else {
		key, err = s.draftCatalogKey(input)
		if err != nil {
			return nil, err
		}
	}
	rows, err := s.providerCatalog(ctx, provider, key, refresh)
	if err != nil {
		return nil, err
	}
	if err = s.checkWorkspaceProvider(ctx, original); err != nil {
		return nil, err
	}
	return rows, ctx.Err()
}

// providerCatalogKey 按连接和配置版本隔离目录。换密钥、地址或账号会换版本，模型开关和令牌续期不影响它。
func providerCatalogKey(record repository.AgentModelProvider) string {
	return fmt.Sprintf("agent:catalog:provider:v1:%d:%d", record.ID, record.ConfigRevision)
}

// draftCatalogKey 用相同连接草稿关联获取和保存请求，Redis 键中不暴露密钥、地址或自定义请求头。
func (s *Service) draftCatalogKey(input agent_req.WorkspaceProviderRequest) (string, error) {
	if len(s.credentialKey) == 0 {
		return "", nil
	}
	// 名称和开关不影响目录。已有连接的 ID 和版本必须参与匹配，防止复用旧凭据的结果。
	input.Name = ""
	input.Enabled = nil
	raw, err := json.Marshal(input)
	if err != nil {
		return "", err
	}
	derive := hmac.New(sha256.New, s.credentialKey)
	derive.Write([]byte("agent-model-catalog:v1"))
	mac := hmac.New(sha256.New, derive.Sum(nil))
	mac.Write(raw)
	return fmt.Sprintf("agent:catalog:draft:v1:%x", mac.Sum(nil)), nil
}

// providerCatalog 在创建凭据快照前读取缓存，避免命中时触发 OAuth 续期。空键表示不缓存。
func (s *Service) providerCatalog(ctx context.Context, provider repository.AgentModelProvider, key string, refresh bool) ([]agent_resp.CatalogModelResponse, error) {
	repo := &s.repository.AgentModelProvider
	if key != "" && !refresh {
		models, err := repo.CachedCatalog(ctx, key)
		if err == nil && len(models) > 0 {
			var rows []agent_resp.CatalogModelResponse
			rows, err = validatedCatalog(models)
			if err == nil {
				return rows, nil
			}
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err != nil {
			slog.Warn("read model catalog cache failed", "error", err)
		}
	}
	// 只缓存校验通过的非空响应，手动刷新失败时保留上一次结果。
	load := func(loadCtx context.Context) ([]agent_resp.CatalogModelResponse, error) {
		snapshot, err := s.savedProviderSnapshot(loadCtx, provider)
		if err != nil {
			return nil, err
		}
		models, err := s.runtime.ListModels(loadCtx, snapshot)
		if err != nil {
			return nil, err
		}
		rows, err := validatedCatalog(models)
		if err != nil {
			return nil, err
		}
		if key != "" && len(rows) > 0 {
			if err := repo.CacheCatalog(loadCtx, key, models); err != nil {
				slog.Warn("write model catalog cache failed", "error", err)
			}
		}
		return rows, nil
	}
	if key == "" {
		return load(ctx)
	}
	pending := s.catalogRefresh.DoChan(key, func() (any, error) {
		// 首个页面离开时其他请求可能仍在等待，共享回源使用独立的有限超时。
		loadCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
		defer cancel()
		return load(loadCtx)
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case result := <-pending:
		if result.Err != nil {
			return nil, result.Err
		}
		return result.Val.([]agent_resp.CatalogModelResponse), nil
	}
}

func (s *Service) checkWorkspaceProvider(ctx context.Context, original repository.AgentModelProvider) error {
	if original.ID == 0 {
		return nil
	}
	current, err := s.repository.AgentModelProvider.Get(ctx, original.ID)
	if err != nil {
		return err
	}
	if current.Version != original.Version {
		return agent_domain.ErrConflict
	}
	return nil
}
func (s *Service) TestWorkspaceModel(ctx context.Context, input agent_req.TestWorkspaceModelRequest) (agent_resp.TestResponse, error) {
	original, provider, err := s.workspaceProvider(ctx, input.Provider)
	if err != nil {
		return agent_resp.TestResponse{}, err
	}
	model, err := s.workspaceModel(ctx, original, provider, input.Model)
	if err != nil {
		return agent_resp.TestResponse{}, err
	}
	response, _, err := s.testWorkspaceModel(ctx, provider, model)
	if err != nil {
		return response, err
	}
	if err = s.checkWorkspaceProvider(ctx, original); err != nil {
		return agent_resp.TestResponse{}, err
	}
	if model.original.ID != 0 {
		current, e := s.repository.AgentModel.Get(ctx, model.original.ID)
		if e != nil {
			return agent_resp.TestResponse{}, e
		}
		if current.Version != model.original.Version || current.ProviderID != model.original.ProviderID {
			return agent_resp.TestResponse{}, agent_domain.ErrConflict
		}
	}
	return response, nil
}

// SaveWorkspace 先验证本次新增/调用变更的模型，网络完成后再用一个短事务提交全部草稿。
func (s *Service) SaveWorkspace(ctx context.Context, input agent_req.SaveWorkspaceRequest) (agent_resp.WorkspaceResponse, error) {
	var response agent_resp.WorkspaceResponse
	if len(input.Models) > 50 || len(input.Removed) > 50 {
		return response, agent_domain.ErrInvalid
	}
	original, provider, err := s.workspaceProvider(ctx, input.Provider)
	if err != nil {
		return response, err
	}
	// 付费模型调用前做一次有索引的重名检查；写入时唯一索引再次保护并发。
	exists, err := s.repository.AgentModelProvider.NameExists(ctx, provider.Name, provider.ID)
	if err != nil {
		return response, err
	}
	if exists {
		return response, agent_domain.ErrProviderNameExists
	}
	models := make([]workspaceModel, 0, len(input.Models))
	seenIDs := make(map[int64]bool)
	seenNames := make(map[string]bool)
	for _, item := range input.Models {
		model, e := s.workspaceModel(ctx, original, provider, item)
		if e != nil {
			return response, e
		}
		if seenNames[model.record.ModelID] || model.original.ID != 0 && seenIDs[model.original.ID] {
			return response, agent_domain.ErrInvalid
		}
		seenNames[model.record.ModelID] = true
		if model.original.ID != 0 {
			seenIDs[model.original.ID] = true
		}
		models = append(models, model)
	}
	removed := input.Removed
	if len(removed) > 0 {
		removed, err = (agent_req.DeleteBatchRequest{Items: removed}).SortedItems()
		if err != nil {
			return response, err
		}
	}
	for _, item := range removed {
		if original.ID == 0 || seenIDs[item.ID] {
			return response, agent_domain.ErrInvalid
		}
	}
	for i := range models {
		if !models[i].needsTest {
			continue
		}
		test, raw, e := s.testWorkspaceModel(ctx, provider, models[i])
		if e != nil {
			return response, e
		}
		for _, check := range test.Checks {
			if check.Name == "generation" && check.Status != "passed" {
				return response, agent_domain.ModelValidationError{ModelID: models[i].record.ModelID}
			}
		}
		models[i].record.Validation = raw
	}
	err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if original.ID != 0 {
			current, e := tx.AgentModelProvider.Lock(ctx, original.ID)
			if e != nil {
				return e
			}
			if current.Version != original.Version {
				return agent_domain.ErrConflict
			}
			if provider.PresetID == agent_domain.CodexPreset {
				// Passwordless renewal can rotate the credential during model validation.
				provider.CredentialCiphertext = current.CredentialCiphertext
			}
		}
		// 先复核所有已保存模型及删除项，任何冲突都不写入父子配置。
		for i, model := range models {
			if model.original.ID != 0 {
				current, e := tx.AgentModel.Lock(ctx, model.original.ID)
				if e != nil {
					return e
				}
				if current.Version != model.original.Version || current.ProviderID != provider.ID {
					return agent_domain.ErrConflict
				}
				if !model.needsTest {
					models[i].record.Validation = current.Validation
				} else {
					// 同一调用版本的局部复测保留其他能力，迟到结果不能覆盖较新检查。
					var previous, incoming modelValidation
					if json.Unmarshal(current.Validation, &previous) == nil && json.Unmarshal(model.record.Validation, &incoming) == nil &&
						previous.ProviderRevision == incoming.ProviderRevision && previous.ModelRevision == incoming.ModelRevision && previous.AdapterRevision == incoming.AdapterRevision {
						for name, check := range previous.Checks {
							if newer, exists := incoming.Checks[name]; exists {
								if newer.TestedAt.Before(check.TestedAt) {
									return agent_domain.ErrConflict
								}
							} else {
								incoming.Checks[name] = check
							}
						}
						raw, err := json.Marshal(incoming)
						if err != nil {
							return err
						}
						models[i].record.Validation = raw
					}
				}
			}
		}
		for _, item := range removed {
			current, e := tx.AgentModel.Lock(ctx, item.ID)
			if e != nil {
				return e
			}
			if current.ProviderID != provider.ID || current.Version != item.Version {
				return agent_domain.ErrConflict
			}
		}
		if original.ID == 0 {
			if e := tx.AgentModelProvider.Create(ctx, &provider); e != nil {
				return e
			}
		} else {
			if e := tx.AgentModelProvider.Update(ctx, provider, original.Version); e != nil {
				return e
			}
		}
		for _, item := range removed {
			if e := tx.AgentModel.Delete(ctx, item.ID, item.Version); e != nil {
				return e
			}
		}
		for _, model := range models {
			if model.original.ID == 0 {
				record := model.record
				if e := tx.AgentModel.Create(ctx, &record); e != nil {
					return e
				}
			} else {
				if e := tx.AgentModel.Update(ctx, model.record, model.original.Version); e != nil {
					return e
				}
			}
		}
		return nil
	})
	if err != nil {
		return response, err
	}
	// 只有事务成功后才允许草稿目录成为正式目录；复制失败时下一次读取会重新获取。
	if original.ID == 0 || provider.ConfigRevision != original.ConfigRevision {
		key, cacheErr := s.draftCatalogKey(input.Provider)
		if cacheErr == nil && key != "" {
			cacheErr = s.repository.AgentModelProvider.AdoptCatalog(ctx, key, providerCatalogKey(provider))
		}
		if cacheErr != nil {
			slog.Warn("adopt model catalog cache failed", "error", cacheErr)
		}
	}
	response.Provider = providerDetail(provider)
	response.Models = make([]agent_resp.ModelDetailResponse, 0, len(models))
	for _, model := range models {
		response.Models = append(response.Models, modelDetail(provider, model.record))
	}
	return response, nil
}
