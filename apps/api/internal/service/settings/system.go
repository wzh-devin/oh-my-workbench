package settings

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"

	settings_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/settings"
	settings_domain "github.com/devin/oh-my-workbench/api/internal/domain/settings"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

type SystemService struct {
	repository *repository.Store
}

func NewSystemService(repository *repository.Store) *SystemService {
	return &SystemService{repository: repository}
}

// Initialize 原子保存首次生成的密钥；多实例启动和重启均使用数据库中的值。
func (s *SystemService) Initialize(ctx context.Context) (settings_dto.RuntimeSettings, error) {
	runtime := settings_dto.RuntimeSettings{}
	record, err := s.repository.SystemSetting.Get(ctx, 0, settings_domain.SystemKey)
	if err != nil {
		return runtime, settings_domain.ErrSystemUnavailable
	}
	if record.ID != 0 {
		return decodeRuntime(record.Value)
	}
	for _, key := range []*string{&runtime.JWTSecret, &runtime.CredentialEncryptionKey} {
		value := make([]byte, 32)
		if _, err := rand.Read(value); err != nil {
			return runtime, err
		}
		*key = base64.StdEncoding.EncodeToString(value)
	}
	value, err := json.Marshal(runtime)
	if err != nil {
		return runtime, err
	}
	record, err = s.repository.SystemSetting.InitializeSystem(ctx, settings_domain.SystemKey, value)
	if err != nil {
		return runtime, settings_domain.ErrSystemUnavailable
	}
	return decodeRuntime(record.Value)
}

// decodeRuntime validates only the keys required by the installed services.
func decodeRuntime(value []byte) (settings_dto.RuntimeSettings, error) {
	var runtime settings_dto.RuntimeSettings
	if err := json.Unmarshal(value, &runtime); err != nil {
		return runtime, fmt.Errorf("系统密钥配置损坏，请恢复原数据库记录")
	}
	return runtime, validateRuntime(runtime)
}

// validateRuntime checks the credentials used by the platform.
func validateRuntime(runtime settings_dto.RuntimeSettings) error {
	if len(runtime.JWTSecret) < 32 {
		return fmt.Errorf("登录签名密钥无效，请恢复原配置")
	}
	key, err := base64.StdEncoding.DecodeString(runtime.CredentialEncryptionKey)
	if err != nil || len(key) != 32 {
		return fmt.Errorf("凭证加密密钥无效，请恢复原配置")
	}
	return nil
}
