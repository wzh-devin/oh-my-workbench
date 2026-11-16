package agent

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
)

func modelSummary(provider repository.AgentModelProvider, record repository.AgentModel) agent_resp.ModelResponse {
	result := mapping.Model(record)
	result.Status = modelStatus(provider, record)
	return result
}

func modelDetail(provider repository.AgentModelProvider, record repository.AgentModel) agent_resp.ModelDetailResponse {
	return agent_resp.ModelDetailResponse{
		ModelResponse: modelSummary(provider, record), Config: record.Config, Validation: record.Validation,
	}
}

func (s *Service) ListModels(ctx context.Context, providerID *int64) ([]agent_resp.ModelResponse, error) {
	if providerID != nil && *providerID <= 0 {
		return nil, agent_domain.ErrInvalid
	}
	records, err := s.repository.AgentModel.List(ctx, providerID)
	if err != nil {
		return nil, err
	}
	// 两次查询完成投影；不逐模型查询服务商，不访问供应商目录。
	providers, err := s.repository.AgentModelProvider.List(ctx)
	if err != nil {
		return nil, err
	}
	byID := make(map[int64]repository.AgentModelProvider, len(providers))
	for _, provider := range providers {
		byID[provider.ID] = provider
	}
	result := make([]agent_resp.ModelResponse, 0, len(records))
	for _, record := range records {
		provider, exists := byID[record.ProviderID]
		item := modelSummary(provider, record)
		if !exists {
			item.Status = "incomplete"
		}
		result = append(result, item)
	}
	return result, nil
}

func (s *Service) GetModel(ctx context.Context, id int64) (agent_resp.ModelDetailResponse, error) {
	if id <= 0 {
		return agent_resp.ModelDetailResponse{}, agent_domain.ErrInvalid
	}
	record, err := s.repository.AgentModel.Get(ctx, id)
	if err != nil {
		return agent_resp.ModelDetailResponse{}, err
	}
	provider, err := s.repository.AgentModelProvider.Get(ctx, record.ProviderID)
	if errors.Is(err, agent_domain.ErrNotFound) {
		result := modelDetail(repository.AgentModelProvider{}, record)
		result.Status = "incomplete"
		return result, nil
	}
	if err != nil {
		return agent_resp.ModelDetailResponse{}, err
	}
	return modelDetail(provider, record), nil
}

func (s *Service) SaveModel(ctx context.Context, input agent_req.SaveModelRequest) (agent_resp.ModelDetailResponse, error) {
	if input.ProviderID <= 0 {
		return agent_resp.ModelDetailResponse{}, agent_domain.ErrInvalid
	}
	record := repository.NewAgentModel(input.ProviderID)
	record.ModelID, record.Name = input.ModelID, strings.TrimSpace(input.Name)
	if input.Enabled != nil {
		record.Enabled = *input.Enabled
	}
	var err error
	record.Config, err = jsonconfig.Marshal(input.Config)
	if err != nil {
		return agent_resp.ModelDetailResponse{}, err
	}
	if err := agent_domain.ValidateModel(record.ModelID, record.Name, record.Config); err != nil {
		return agent_resp.ModelDetailResponse{}, err
	}
	var provider repository.AgentModelProvider
	err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		var err error
		provider, err = tx.AgentModelProvider.Lock(ctx, record.ProviderID)
		if err != nil {
			return err
		}
		if err := agent_domain.ValidateProvider(provider.Config, len(provider.CredentialCiphertext) > 0); err != nil {
			return err
		}
		record.Validation, err = s.verifyModel(input.VerificationToken, provider, record)
		if err != nil {
			return err
		}
		return tx.AgentModel.Create(ctx, &record)
	})
	if err != nil {
		return agent_resp.ModelDetailResponse{}, err
	}
	return modelDetail(provider, record), nil
}

// 所有模型写入都先按 ID 升序锁服务商，再锁模型，避免与删除和换服务商互相死锁。
func lockModelProviders(ctx context.Context, tx *repository.Store, ids []int64) (map[int64]repository.AgentModelProvider, error) {
	ids = slices.Clone(ids)
	slices.Sort(ids)
	result := make(map[int64]repository.AgentModelProvider)
	for _, id := range slices.Compact(ids) {
		provider, err := tx.AgentModelProvider.Lock(ctx, id)
		if err != nil {
			return nil, err
		}
		result[id] = provider
	}
	return result, nil
}

func (s *Service) UpdateModel(ctx context.Context, input agent_req.UpdateModelRequest) (agent_resp.ModelDetailResponse, error) {
	if input.ID <= 0 || input.Version <= 0 || input.Patch == nil {
		return agent_resp.ModelDetailResponse{}, agent_domain.ErrInvalid
	}
	original, err := s.repository.AgentModel.Get(ctx, input.ID)
	if err != nil {
		return agent_resp.ModelDetailResponse{}, err
	}
	providerID := original.ProviderID
	if input.Patch.ProviderID != nil {
		providerID = *input.Patch.ProviderID
	}
	if providerID <= 0 {
		return agent_resp.ModelDetailResponse{}, agent_domain.ErrInvalid
	}
	var result agent_resp.ModelDetailResponse
	err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		providers, err := lockModelProviders(ctx, tx, []int64{original.ProviderID, providerID})
		if err != nil {
			return err
		}
		record, err := tx.AgentModel.Lock(ctx, input.ID)
		if err != nil {
			return err
		}
		if record.Version != input.Version || record.ProviderID != original.ProviderID {
			return agent_domain.ErrConflict
		}
		before, _, err := modelExecution(providers[record.ProviderID], record)
		if err != nil {
			return err
		}
		previousModelID := record.ModelID
		patch := input.Patch
		record.ProviderID = providerID
		if patch.ModelID != nil {
			record.ModelID = *patch.ModelID
		}
		if patch.Name != nil {
			record.Name = strings.TrimSpace(*patch.Name)
		}
		if patch.Enabled != nil {
			record.Enabled = *patch.Enabled
		}
		record.Config, err = jsonconfig.Merge(record.Config, patch.Config)
		if err != nil {
			return err
		}
		if err := agent_domain.ValidateModel(record.ModelID, record.Name, record.Config); err != nil {
			return err
		}
		provider := providers[providerID]
		after, _, err := modelExecution(provider, record)
		if err != nil {
			return err
		}
		changed := providerID != original.ProviderID || record.ModelID != previousModelID || !bytes.Equal(before, after)
		if changed {
			record.ConfigRevision++
		}
		if changed || input.VerificationToken != "" {
			if err := agent_domain.ValidateProvider(provider.Config, len(provider.CredentialCiphertext) > 0); err != nil {
				return err
			}
			record.Validation, err = s.verifyModel(input.VerificationToken, provider, record)
			if err != nil {
				return err
			}
		}
		record.Version++
		record.UpdatedAt = time.Now().UTC()
		if err := tx.AgentModel.Update(ctx, record, input.Version); err != nil {
			return err
		}
		result = modelDetail(provider, record)
		return nil
	})
	if err != nil {
		return agent_resp.ModelDetailResponse{}, err
	}
	return result, nil
}

func (s *Service) DeleteModels(ctx context.Context, input agent_req.DeleteBatchRequest) error {
	items, err := input.SortedItems()
	if err != nil {
		return err
	}
	providerIDs := make([]int64, 0, len(items))
	originalProviders := make(map[int64]int64, len(items))
	for _, item := range items {
		record, err := s.repository.AgentModel.Get(ctx, item.ID)
		if err != nil {
			return err
		}
		providerIDs = append(providerIDs, record.ProviderID)
		originalProviders[item.ID] = record.ProviderID
	}
	err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		if _, err := lockModelProviders(ctx, tx, providerIDs); err != nil {
			return err
		}
		for _, item := range items {
			record, err := tx.AgentModel.Lock(ctx, item.ID)
			if err != nil {
				return err
			}
			if record.Version != item.Version || record.ProviderID != originalProviders[item.ID] {
				return agent_domain.ErrConflict
			}
		}
		for _, item := range items {
			if err := tx.AgentModel.Delete(ctx, item.ID, item.Version); err != nil {
				return err
			}
		}
		ids := make([]int64, len(items))
		for i, item := range items {
			ids[i] = item.ID
		}
		return tx.SystemSetting.ClearAgentDefaultModel(ctx, ids)
	})
	return err
}

type modelCheck struct {
	Status   string    `json:"status"`
	TestedAt time.Time `json:"testedAt"`
}

type modelValidation struct {
	ProviderRevision int                   `json:"providerRevision"`
	ModelRevision    int                   `json:"modelRevision"`
	AdapterRevision  string                `json:"adapterRevision"`
	Checks           map[string]modelCheck `json:"checks"`
}

func modelExecution(provider repository.AgentModelProvider, model repository.AgentModel) (json.RawMessage, string, error) {
	raw, err := agent_domain.ModelExecutionConfig(model.Config)
	if err != nil {
		return nil, "", err
	}
	value, err := jsonconfig.Parse(raw)
	if err != nil {
		return nil, "", err
	}
	protocol := jsonconfig.String(value, "protocol")
	if protocol == "" {
		providerConfig, err := jsonconfig.Parse(provider.Config)
		if err != nil {
			return nil, "", err
		}
		protocol = jsonconfig.String(providerConfig, "defaultProtocol")
	}
	if !agent_domain.KnownProtocol(protocol) {
		return nil, "", agent_domain.ErrInvalid
	}
	value["protocol"], err = json.Marshal(protocol)
	if err != nil {
		return nil, "", err
	}
	raw, err = jsonconfig.Marshal(value)
	// 此版本是保存/验票契约；实现适配器时两端统一，改变调用解释时升级。
	return raw, protocol + ":1", err
}

// 此状态只表示基础文本生成；工具/流式场景需另外读取各自 checks。
func modelStatus(provider repository.AgentModelProvider, model repository.AgentModel) string {
	if !provider.Enabled || !model.Enabled {
		return "disabled"
	}
	if agent_domain.ValidateProvider(provider.Config, len(provider.CredentialCiphertext) > 0) != nil ||
		agent_domain.ValidateModel(model.ModelID, model.Name, model.Config) != nil {
		return "incomplete"
	}
	var validation modelValidation
	if json.Unmarshal(model.Validation, &validation) != nil {
		return "unverified"
	}
	check, exists := validation.Checks["generation"]
	if !exists {
		return "unverified"
	}
	_, adapterRevision, err := modelExecution(provider, model)
	if err != nil {
		return "incomplete"
	}
	if validation.ProviderRevision != provider.ConfigRevision || validation.ModelRevision != model.ConfigRevision ||
		validation.AdapterRevision != adapterRevision {
		return "needs_retest"
	}
	if check.Status == "failed" {
		return "failed"
	}
	if check.Status != "passed" || check.TestedAt.IsZero() {
		return "unverified"
	}
	return "ready"
}

type modelProof struct {
	ModelConfigID    string                `json:"modelConfigId,omitempty"`
	ModelVersion     int                   `json:"modelVersion,omitempty"`
	ProviderID       string                `json:"providerId"`
	ProviderRevision int                   `json:"providerRevision"`
	ModelID          string                `json:"modelId"`
	ConfigHash       string                `json:"configHash"`
	AdapterRevision  string                `json:"adapterRevision"`
	Checks           map[string]modelCheck `json:"checks"`
	IssuedAt         int64                 `json:"issuedAt"`
	ExpiresAt        int64                 `json:"expiresAt"`
}

func (s *Service) verificationMAC(payload string) ([]byte, error) {
	if len(s.credentialKey) != 32 {
		return nil, agent_domain.ErrUnavailable
	}
	derive := hmac.New(sha256.New, s.credentialKey)
	_, _ = derive.Write([]byte("agent-model-verification:v1"))
	mac := hmac.New(sha256.New, derive.Sum(nil))
	_, _ = mac.Write([]byte(payload))
	return mac.Sum(nil), nil
}

func (s *Service) verifyModel(token string, provider repository.AgentModelProvider, model repository.AgentModel) (json.RawMessage, error) {
	if len(token) == 0 || len(token) > 16384 {
		return nil, agent_domain.ErrInvalid
	}
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return nil, agent_domain.ErrInvalid
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, agent_domain.ErrInvalid
	}
	expected, err := s.verificationMAC(parts[0])
	if err != nil {
		return nil, err
	}
	if !hmac.Equal(signature, expected) {
		return nil, agent_domain.ErrInvalid
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, agent_domain.ErrInvalid
	}
	var proof modelProof
	if json.Unmarshal(payload, &proof) != nil {
		return nil, agent_domain.ErrInvalid
	}
	now := time.Now().UTC()
	if proof.IssuedAt <= 0 || proof.IssuedAt > now.Unix()+30 ||
		proof.ExpiresAt <= proof.IssuedAt || proof.ExpiresAt-proof.IssuedAt > 600 {
		return nil, agent_domain.ErrInvalid
	}
	if proof.ExpiresAt <= now.Unix() || proof.ProviderID != strconv.FormatInt(provider.ID, 10) ||
		proof.ProviderRevision != provider.ConfigRevision || proof.ModelID != model.ModelID {
		return nil, agent_domain.ErrConflict
	}
	if proof.ModelConfigID != "" && (proof.ModelConfigID != strconv.FormatInt(model.ID, 10) || proof.ModelVersion != model.Version) {
		return nil, agent_domain.ErrConflict
	}
	raw, adapterRevision, err := modelExecution(provider, model)
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(raw)
	if proof.ConfigHash != hex.EncodeToString(digest[:]) || proof.AdapterRevision != adapterRevision {
		return nil, agent_domain.ErrConflict
	}
	if proof.Checks["generation"].Status != "passed" {
		return nil, agent_domain.ErrInvalid
	}
	for name, check := range proof.Checks {
		if name != "generation" && name != "streaming" && name != "tools" {
			return nil, agent_domain.ErrInvalid
		}
		if check.Status != "passed" && check.Status != "failed" {
			return nil, agent_domain.ErrInvalid
		}
		if check.TestedAt.IsZero() || check.TestedAt.Unix() < proof.IssuedAt-600 ||
			check.TestedAt.Unix() > proof.IssuedAt+30 {
			return nil, agent_domain.ErrInvalid
		}
	}
	// 同一调用版本的局部重测保留其他能力；旧结果不能覆盖较新的验证。
	var previous modelValidation
	if json.Unmarshal(model.Validation, &previous) == nil && previous.ProviderRevision == provider.ConfigRevision &&
		previous.ModelRevision == model.ConfigRevision && previous.AdapterRevision == adapterRevision {
		for name, check := range previous.Checks {
			if incoming, exists := proof.Checks[name]; exists {
				if incoming.TestedAt.Before(check.TestedAt) {
					return nil, agent_domain.ErrConflict
				}
			} else {
				proof.Checks[name] = check
			}
		}
	}
	return json.Marshal(modelValidation{
		ProviderRevision: provider.ConfigRevision, ModelRevision: model.ConfigRevision,
		AdapterRevision: adapterRevision, Checks: proof.Checks,
	})
}
