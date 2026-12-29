package agent

import (
	"bytes"
	"context"
	"crypto/cipher"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"unicode"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
	"golang.org/x/sync/singleflight"
)

// Runtime 隔离传输细节；模型目录和实际调用只由 Node 模型服务负责。
type Runtime interface {
	ListModels(context.Context, agent_dto.ProviderSnapshot) ([]agent_dto.CatalogModel, error)
	TestProvider(context.Context, agent_dto.ProviderSnapshot) (agent_dto.TestResult, error)
	TestModel(context.Context, agent_dto.ModelSnapshot) (agent_dto.TestResult, error)
}

type Service struct {
	repository     *repository.Store
	runtime        Runtime
	credentialKey  []byte
	cipher         cipher.AEAD
	codexLogins    codexLoginFlows
	codexRefresh   singleflight.Group
	catalogRefresh singleflight.Group
}

type Options struct {
	Runtime                 Runtime
	CredentialEncryptionKey string
}

func NewService(repos *repository.Store, options Options) (*Service, error) {
	key, err := credentialkey.Decode(options.CredentialEncryptionKey)
	if err != nil {
		return nil, err
	}
	s := &Service{repository: repos, runtime: options.Runtime, credentialKey: key}
	if len(key) != 0 {
		s.cipher, err = credentialkey.NewCipher(key)
		if err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *Service) applyCredential(providerID int64, current []byte, input *agent_req.CredentialRequest) ([]byte, bool, error) {
	if err := validateCredential(input); err != nil {
		return nil, false, err
	}
	if input == nil {
		return current, false, nil
	}
	switch input.Operation {
	case "keep":
		return current, false, nil
	case "clear":
		return nil, len(current) > 0, nil
	case "replace":
		plain, err := json.Marshal(struct {
			APIKey string `json:"apiKey"`
		}{input.APIKey})
		if err != nil {
			return nil, false, err
		}
		if len(current) > 0 {
			old, err := credentialkey.Decrypt(s.cipher, current, agent_domain.CredentialAAD(providerID))
			if err != nil {
				return nil, false, agent_domain.ErrUnavailable
			}
			if bytes.Equal(old, plain) {
				return current, false, nil
			}
		}
		if s.cipher == nil {
			return nil, false, agent_domain.ErrUnavailable
		}
		encrypted, err := credentialkey.Encrypt(s.cipher, plain, agent_domain.CredentialAAD(providerID))
		return encrypted, err == nil, err
	default:
		return nil, false, agent_domain.ErrInvalid
	}
}

// validateCredential 由保存和测试共用，保持凭据操作和密钥格式规则一致。
func validateCredential(input *agent_req.CredentialRequest) error {
	if input == nil {
		return nil
	}

	switch input.Operation {
	case "keep", "clear":
		if input.APIKey == "" {
			return nil
		}
	case "replace":
		key := input.APIKey
		if key != "" && len(key) <= 16384 &&
			strings.IndexFunc(key, unicode.IsSpace) < 0 &&
			strings.IndexFunc(key, unicode.IsControl) < 0 {
			return nil
		}
	}

	return agent_domain.ErrInvalid
}

// providerCredentials 准备本次调用的明文凭据，不修改已保存的配置。
func (s *Service) providerCredentials(
	record repository.AgentModelProvider,
	input *agent_req.CredentialRequest,
) (json.RawMessage, error) {
	if err := validateCredential(input); err != nil {
		return nil, err
	}

	if input != nil {
		switch input.Operation {
		case "replace":
			return json.Marshal(struct {
				APIKey string `json:"apiKey"`
			}{input.APIKey})
		case "clear":
			return nil, nil
		}
	}

	if len(record.CredentialCiphertext) == 0 {
		return nil, nil
	}
	plain, err := credentialkey.Decrypt(
		s.cipher,
		record.CredentialCiphertext,
		agent_domain.CredentialAAD(record.ID),
	)
	if err != nil {
		return nil, agent_domain.ErrUnavailable
	}
	return plain, nil
}

// ResolveChatModel 校验模型与服务商处于可用状态，并构造单次聊天执行所需的带凭据快照。
func (s *Service) ResolveChatModel(ctx context.Context, modelID int64) (agent_dto.ModelSnapshot, error) {
	model, err := s.repository.AgentModel.Get(ctx, modelID)
	if errors.Is(err, agent_domain.ErrNotFound) {
		return agent_dto.ModelSnapshot{}, agent_domain.ErrChatModelUnavailable
	}
	if err != nil {
		return agent_dto.ModelSnapshot{}, err
	}
	provider, err := s.repository.AgentModelProvider.Get(ctx, model.ProviderID)
	if errors.Is(err, agent_domain.ErrNotFound) {
		return agent_dto.ModelSnapshot{}, agent_domain.ErrChatModelUnavailable
	}
	if err != nil {
		return agent_dto.ModelSnapshot{}, err
	}
	if modelStatus(provider, model) != agent_domain.ModelStatusReady {
		return agent_dto.ModelSnapshot{}, agent_domain.ErrChatModelUnavailable
	}
	fields, _, err := modelExecutionFields(provider, model)
	if err != nil {
		return agent_dto.ModelSnapshot{}, agent_domain.ErrChatModelUnavailable
	}
	var capabilities struct {
		Tools *bool `json:"tools"`
	}
	if raw, ok := fields["capabilities"]; ok && json.Unmarshal(raw, &capabilities) != nil {
		return agent_dto.ModelSnapshot{}, agent_domain.ErrChatModelUnavailable
	}
	config, err := jsonconfig.Marshal(fields)
	if err != nil {
		return agent_dto.ModelSnapshot{}, agent_domain.ErrChatModelUnavailable
	}
	// 只在聊天快照中继承服务商默认上限；测试与验票使用的执行配置不含继承值，修改默认值不会使测试结果失效。
	if config, err = agent_domain.InheritLimits(config, provider.Config); err != nil {
		return agent_dto.ModelSnapshot{}, agent_domain.ErrChatModelUnavailable
	}
	snapshot, err := s.savedProviderSnapshot(ctx, provider)
	if err != nil {
		return agent_dto.ModelSnapshot{}, err
	}
	passedChecks := []string{"generation"}
	var validation modelValidation
	if json.Unmarshal(model.Validation, &validation) == nil {
		for _, name := range []string{"streaming", "tools", "vision"} {
			if check, ok := validation.Checks[name]; ok && check.Status == "passed" {
				passedChecks = append(passedChecks, name)
			}
		}
	}
	return agent_dto.ModelSnapshot{
		Provider:       snapshot,
		ModelConfigID:  strconv.FormatInt(model.ID, 10),
		ModelID:        model.ModelID,
		ConfigRevision: int32(model.ConfigRevision),
		Config:         config,
		Checks:         passedChecks,
		ToolCalling:    capabilities.Tools,
	}, nil
}
