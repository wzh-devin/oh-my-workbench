package agent

import (
	"bytes"
	"context"
	"crypto/cipher"
	"encoding/json"
	"strings"
	"unicode"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
)

// Runtime 隔离传输细节；模型目录和实际调用只由 Node 模型服务负责。
type Runtime interface {
	ListModels(context.Context, agent_dto.ProviderSnapshot) ([]agent_dto.CatalogModel, error)
	ProbeProvider(context.Context, agent_dto.ProviderSnapshot) (agent_dto.Probe, error)
	ProbeModel(context.Context, agent_dto.ModelSnapshot) (agent_dto.Probe, error)
}

type Service struct {
	repository    *repository.Store
	runtime       Runtime
	credentialKey []byte
	cipher        cipher.AEAD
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
	if input == nil {
		return current, false, nil
	}
	switch input.Operation {
	case "keep":
		if input.APIKey != "" {
			return nil, false, agent_domain.ErrInvalid
		}
		return current, false, nil
	case "clear":
		if input.APIKey != "" {
			return nil, false, agent_domain.ErrInvalid
		}
		return nil, len(current) > 0, nil
	case "replace":
		if strings.TrimSpace(input.APIKey) == "" || len(input.APIKey) > 16384 || strings.IndexFunc(input.APIKey, unicode.IsSpace) >= 0 ||
			strings.IndexFunc(input.APIKey, unicode.IsControl) >= 0 {
			return nil, false, agent_domain.ErrInvalid
		}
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
