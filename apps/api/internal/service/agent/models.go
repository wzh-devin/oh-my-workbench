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

// modelSummary 在已有模型查询结果上投影列表字段，不向目录暴露完整配置。
func modelSummary(provider repository.AgentModelProvider, record repository.AgentModel) agent_resp.ModelResponse {
	result := mapping.Model(record)
	result.Status = modelStatus(provider, record)
	var config struct {
		Capabilities *agent_resp.ModelCapabilities `json:"capabilities"`
	}
	if json.Unmarshal(record.Config, &config) == nil {
		result.Capabilities = config.Capabilities
	}
	result.Reasoning = extractReasoningCapability(provider, record)
	// 已保存的模型与服务商配置都经过校验；ContextLimit 对无法解析的配置同样视为窗口未知。
	if config, err := agent_domain.InheritLimits(record.Config, provider.Config); err == nil {
		result.ContextWindow = agent_domain.ContextLimit(config)
	}
	return result
}

// extractReasoningCapability 优先读取供应商目录写入的思考能力；目录未声明时按协议与模型特征自动推断，无需用户手动配置。
func extractReasoningCapability(provider repository.AgentModelProvider, record repository.AgentModel) *agent_resp.ReasoningCapability {
	root, err := jsonconfig.Parse(record.Config)
	if err == nil {
		if capsRaw, ok := root["capabilities"]; ok && !jsonconfig.IsNull(capsRaw) {
			if caps, err := jsonconfig.Parse(capsRaw); err == nil {
				if flag, ok := caps["reasoning"]; ok && !jsonconfig.IsNull(flag) {
					var enabled bool
					if json.Unmarshal(flag, &enabled) == nil {
						if !enabled {
							return nil
						}
						return buildReasoningCapability(caps, root)
					}
				}
			}
		}
	}
	return inferProtocolReasoningCapability(provider, record)
}

func buildReasoningCapability(caps, root map[string]json.RawMessage) *agent_resp.ReasoningCapability {
	allowed := map[string]bool{
		"off": true, "minimal": true, "low": true, "medium": true, "high": true, "xhigh": true,
	}
	var levels []string
	if listRaw, ok := caps["reasoningEfforts"]; ok && !jsonconfig.IsNull(listRaw) {
		var parsed []string
		if json.Unmarshal(listRaw, &parsed) == nil {
			seen := make(map[string]bool, len(parsed))
			for _, item := range parsed {
				if allowed[item] && !seen[item] {
					seen[item] = true
					levels = append(levels, item)
				}
			}
		}
	}
	if len(levels) == 0 {
		levels = []string{"low", "medium", "high"}
	}
	defaultLevel := levels[0]
	if slices.Contains(levels, "medium") {
		defaultLevel = "medium"
	}
	if defaultsRaw, ok := root["defaults"]; ok && !jsonconfig.IsNull(defaultsRaw) {
		if defaults, err := jsonconfig.Parse(defaultsRaw); err == nil {
			if candidate := jsonconfig.String(defaults, "reasoningEffort"); candidate != "" && slices.Contains(levels, candidate) {
				defaultLevel = candidate
			}
		}
	}
	return &agent_resp.ReasoningCapability{
		Levels:       levels,
		DefaultLevel: defaultLevel,
	}
}

// inferProtocolReasoningCapability 参照 Pi Agent 对各协议模型的推理定义，在目录未返回能力字段时提供自动兜底。
func inferProtocolReasoningCapability(provider repository.AgentModelProvider, record repository.AgentModel) *agent_resp.ReasoningCapability {
	token := strings.ToLower(record.ModelID + " " + record.Name)
	protocol := ""
	if cfg, err := jsonconfig.Parse(record.Config); err == nil {
		protocol = jsonconfig.String(cfg, "protocol")
	}
	if protocol == "" {
		if pcfg, err := jsonconfig.Parse(provider.Config); err == nil {
			protocol = jsonconfig.String(pcfg, "defaultProtocol")
		}
	}
	if provider.PresetID == agent_domain.CodexPreset || protocol == agent_domain.CodexProtocol {
		return &agent_resp.ReasoningCapability{
			Levels:       []string{"minimal", "low", "medium", "high", "xhigh"},
			DefaultLevel: "medium",
		}
	}
	isOpenAIReasoning := func(s string) bool {
		return strings.Contains(s, "gpt-5") || strings.Contains(s, "gpt-6") ||
			strings.Contains(s, "o1") || strings.Contains(s, "o3") || strings.Contains(s, "o4")
	}
	switch provider.PresetID {
	case "openai":
		if isOpenAIReasoning(token) {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"low", "medium", "high"},
				DefaultLevel: "medium",
			}
		}
		return nil
	case "anthropic":
		if strings.Contains(token, "claude-3-7") || strings.Contains(token, "claude-3.7") ||
			strings.Contains(token, "claude-4") || strings.Contains(token, "claude-5") ||
			strings.Contains(token, "sonnet-4") || strings.Contains(token, "opus-4") || strings.Contains(token, "haiku-4") ||
			strings.Contains(token, "sonnet-5") || strings.Contains(token, "opus-5") || strings.Contains(token, "haiku-5") {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"off", "low", "medium", "high"},
				DefaultLevel: "medium",
			}
		}
		return nil
	case "deepseek":
		if strings.Contains(token, "r1") || strings.Contains(token, "reasoner") {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"low", "medium", "high"},
				DefaultLevel: "medium",
			}
		}
		if strings.Contains(token, "v4") || strings.Contains(token, "v3.2") || strings.Contains(token, "pro") {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"off", "low", "medium", "high"},
				DefaultLevel: "medium",
			}
		}
		return nil
	case "gemini":
		if strings.Contains(token, "2.5-pro") || strings.Contains(token, "3-pro") {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"low", "medium", "high"},
				DefaultLevel: "medium",
			}
		}
		if strings.Contains(token, "2.5-flash") || strings.Contains(token, "thinking") {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"off", "low", "medium", "high"},
				DefaultLevel: "low",
			}
		}
		return nil
	case "ollama":
		if strings.Contains(token, "qwen3") || strings.Contains(token, "deepseek-r1") || strings.Contains(token, "qwq") {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"off", "medium", "high"},
				DefaultLevel: "medium",
			}
		}
		return nil
	default:
		if isOpenAIReasoning(token) || strings.Contains(token, "reasoner") ||
			strings.Contains(token, "thinking") || strings.Contains(token, "r1") {
			return &agent_resp.ReasoningCapability{
				Levels:       []string{"low", "medium", "high"},
				DefaultLevel: "medium",
			}
		}
		return nil
	}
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

// DeleteModels 锁定所属服务商并复核版本后整批删除模型。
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
		return nil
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

// modelExecutionFields 解析模型实际使用的协议与配置，供聊天和验证分别取用。
func modelExecutionFields(provider repository.AgentModelProvider, model repository.AgentModel) (agent_domain.Config, string, error) {
	raw, err := agent_domain.ModelExecutionConfig(model.Config)
	if err != nil {
		return nil, "", err
	}
	value, err := jsonconfig.Parse(raw)
	if err != nil {
		return nil, "", err
	}
	providerConfig, err := jsonconfig.Parse(provider.Config)
	if err != nil {
		return nil, "", err
	}
	providerProtocol := jsonconfig.String(providerConfig, "defaultProtocol")
	protocol := jsonconfig.String(value, "protocol")
	if protocol == "" {
		protocol = providerProtocol
	}
	if !agent_domain.KnownProtocol(protocol) || (protocol == agent_domain.CodexProtocol) != (providerProtocol == agent_domain.CodexProtocol) {
		return nil, "", agent_domain.ErrInvalid
	}
	value["protocol"], err = json.Marshal(protocol)
	if err != nil {
		return nil, "", err
	}
	return value, protocol + ":1", nil
}

// modelExecution 提取探测与验票共用的配置，聊天能力开关不改变文本请求或验证版本。
func modelExecution(provider repository.AgentModelProvider, model repository.AgentModel) (json.RawMessage, string, error) {
	value, revision, err := modelExecutionFields(provider, model)
	if err != nil {
		return nil, "", err
	}
	if raw, ok := value["capabilities"]; ok {
		caps, err := jsonconfig.Parse(raw)
		if err != nil {
			return nil, "", err
		}
		// 能力声明不参与基础文本探测，避免仅修改声明就触发计费请求。
		for _, key := range agent_domain.ModelCapabilityFlags() {
			delete(caps, key)
		}
		if len(caps) == 0 {
			delete(value, "capabilities")
		} else if value["capabilities"], err = jsonconfig.Marshal(caps); err != nil {
			return nil, "", err
		}
	}
	raw, err := jsonconfig.Marshal(value)
	return raw, revision, err
}

// modelStatus 只表示基础文本生成的验证状态。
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
		if name != "generation" && name != "streaming" && name != "tools" && name != "vision" {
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
