package agent

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"math"
	"strconv"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
)

func (s *Service) savedProviderSnapshot(ctx context.Context, record repository.AgentModelProvider) (agent_dto.ProviderSnapshot, error) {
	var snapshot agent_dto.ProviderSnapshot
	if record.ConfigRevision <= 0 || record.ConfigRevision > math.MaxInt32 {
		return snapshot, agent_domain.ErrUnavailable
	}
	if err := agent_domain.ValidateProvider(record.Config, len(record.CredentialCiphertext) > 0); err != nil {
		return snapshot, err
	}
	config, err := jsonconfig.Parse(record.Config)
	if err != nil {
		return snapshot, err
	}
	var credentials json.RawMessage
	if jsonconfig.String(config, "authType") == agent_domain.CodexAuthType {
		credentials, err = s.codexRuntimeCredentials(ctx, record)
	} else {
		credentials, err = s.providerCredentials(record, nil)
	}
	if err != nil {
		return snapshot, err
	}
	if len(credentials) == 0 {
		credentials = json.RawMessage(`{}`)
	}
	return agent_dto.ProviderSnapshot{ProviderID: strconv.FormatInt(record.ID, 10), ConfigRevision: int32(record.ConfigRevision),
		Protocol: jsonconfig.String(config, "defaultProtocol"), Config: record.Config, Credentials: credentials}, nil
}

// TestModel 的供应商调用在事务外；签发前重新锁定版本，保存时再次验票。
func (s *Service) TestModel(ctx context.Context, input agent_req.TestModelRequest) (agent_resp.TestResponse, error) {
	var response agent_resp.TestResponse
	if err := ctx.Err(); err != nil {
		return response, err
	}
	if input.ProviderID <= 0 || (input.ID == nil) != (input.Version == nil) ||
		input.ID != nil && (*input.ID <= 0 || *input.Version <= 0) || len(input.Checks) == 0 || len(input.Checks) > 4 {
		return response, agent_domain.ErrInvalid
	}
	checks := []string{"generation"}
	seen := make(map[string]bool)
	for _, check := range input.Checks {
		if seen[check] || (check != "generation" && check != "streaming" && check != "tools" && check != "vision") {
			return response, agent_domain.ErrInvalid
		}
		seen[check] = true
		if check != "generation" {
			checks = append(checks, check)
		}
	}
	config, err := jsonconfig.Marshal(input.Config)
	if err != nil {
		return response, err
	}
	if err := agent_domain.ValidateModel(input.ModelID, "model", config); err != nil {
		return response, err
	}
	if s.repository == nil || s.runtime == nil || len(s.credentialKey) != 32 {
		return response, agent_domain.ErrUnavailable
	}
	provider, err := s.repository.AgentModelProvider.Get(ctx, input.ProviderID)
	if err != nil {
		return response, err
	}
	snapshot, err := s.savedProviderSnapshot(ctx, provider)
	if err != nil {
		return response, err
	}
	model := repository.AgentModel{ProviderID: input.ProviderID, ModelID: input.ModelID, Config: config, ConfigRevision: 1}
	var original repository.AgentModel
	if input.ID != nil {
		original, err = s.repository.AgentModel.Get(ctx, *input.ID)
		if err != nil {
			return response, err
		}
		if original.Version != *input.Version {
			return response, agent_domain.ErrConflict
		}
		model.ID, model.Version, model.ConfigRevision = original.ID, original.Version, original.ConfigRevision
		// 配置版本与 UpdateModel 的有效配置比较规则相同。
		oldProvider, err := s.repository.AgentModelProvider.Get(ctx, original.ProviderID)
		if err != nil {
			return response, err
		}
		before, _, err := modelExecution(oldProvider, original)
		if err != nil {
			return response, err
		}
		after, _, err := modelExecution(provider, model)
		if err != nil {
			return response, err
		}
		if original.ProviderID != model.ProviderID || original.ModelID != model.ModelID || !bytes.Equal(before, after) {
			model.ConfigRevision++
		}
	}
	if model.ConfigRevision <= 0 || model.ConfigRevision > math.MaxInt32 {
		return response, agent_domain.ErrUnavailable
	}
	execution, revision, err := modelExecution(provider, model)
	if err != nil {
		return response, err
	}
	modelConfigID := ""
	if input.ID != nil {
		modelConfigID = strconv.FormatInt(model.ID, 10)
	}
	result, err := s.runtime.TestModel(ctx, agent_dto.ModelSnapshot{Provider: snapshot, ModelConfigID: modelConfigID,
		ModelID: model.ModelID, ConfigRevision: int32(model.ConfigRevision), Config: execution, Checks: checks})
	if cancelErr := ctx.Err(); cancelErr != nil {
		return response, cancelErr
	}
	if err != nil {
		return response, err
	}
	if err := result.Validate(checks...); err != nil {
		return response, err
	}
	if result.AdapterRevision != revision {
		return response, agent_domain.ErrUnavailable
	}
	response.AdapterRevision = result.AdapterRevision
	response.Checks = make([]agent_resp.TestCheckResponse, 0, len(result.Checks))
	proofChecks := make(map[string]modelCheck)
	// 使用本机签发时间，避免依赖 Runtime 的墙上时钟；不信任供应商时间戳。
	now := time.Now().UTC()
	for _, check := range result.Checks {
		response.Checks = append(response.Checks, agent_resp.TestCheckResponse{Name: check.Name, Status: check.Status,
			TestedAt: now.Format(time.RFC3339Nano), ErrorCode: check.ErrorCode, Message: check.Message})
		proofChecks[check.Name] = modelCheck{Status: check.Status, TestedAt: now}
	}
	err = s.repository.AgentModelProvider.Write(ctx, func(tx *repository.Store) error {
		current, err := tx.AgentModelProvider.Lock(ctx, provider.ID)
		if err != nil {
			return err
		}
		if current.ConfigRevision != provider.ConfigRevision {
			return agent_domain.ErrConflict
		}
		if input.ID != nil {
			currentModel, err := tx.AgentModel.Lock(ctx, original.ID)
			if err != nil {
				return err
			}
			if currentModel.Version != original.Version || currentModel.ProviderID != original.ProviderID {
				return agent_domain.ErrConflict
			}
			if model.ProviderID == original.ProviderID && model.ModelID == original.ModelID && model.ConfigRevision == original.ConfigRevision {
				var validation modelValidation
				if json.Unmarshal(currentModel.Validation, &validation) != nil || validation.ProviderRevision != provider.ConfigRevision || validation.ModelRevision != model.ConfigRevision || validation.AdapterRevision != revision {
					validation = modelValidation{ProviderRevision: provider.ConfigRevision, ModelRevision: model.ConfigRevision, AdapterRevision: revision}
				}
				if validation.Checks == nil {
					validation.Checks = make(map[string]modelCheck)
				}
				for name, check := range proofChecks {
					if validation.Checks[name].TestedAt.After(check.TestedAt) {
						return agent_domain.ErrConflict
					}
					validation.Checks[name] = check
				}
				raw, err := json.Marshal(validation)
				if err != nil {
					return err
				}
				if err := tx.AgentModel.RecordValidation(ctx, original.ID, original.Version, raw); err != nil {
					return err
				}
			}
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if proofChecks["generation"].Status != "passed" {
			return nil
		}
		digest := sha256.Sum256(execution)
		proof := modelProof{ProviderID: snapshot.ProviderID, ProviderRevision: provider.ConfigRevision, ModelID: model.ModelID,
			ModelConfigID: modelConfigID, ModelVersion: model.Version,
			ConfigHash: hex.EncodeToString(digest[:]), AdapterRevision: revision, Checks: proofChecks,
			IssuedAt: now.Unix(), ExpiresAt: now.Add(10 * time.Minute).Unix()}
		payload, err := json.Marshal(proof)
		if err != nil {
			return err
		}
		encoded := base64.RawURLEncoding.EncodeToString(payload)
		signature, err := s.verificationMAC(encoded)
		if err != nil {
			return err
		}
		response.VerificationToken = encoded + "." + base64.RawURLEncoding.EncodeToString(signature)
		return nil
	})
	if err != nil {
		return agent_resp.TestResponse{}, err
	}
	return response, nil
}
