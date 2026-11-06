package service

import (
	"context"
	"crypto/cipher"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	auth_repo "github.com/devin/oh-my-workbench/api/internal/modules/auth/repository"
	settings_domain "github.com/devin/oh-my-workbench/api/internal/modules/settings/domain"
	settings_repo "github.com/devin/oh-my-workbench/api/internal/modules/settings/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
	password_util "github.com/devin/oh-my-workbench/api/internal/shared/password"
)

type ModelService struct {
	settings_repo *settings_repo.Repository
	auth_repo *auth_repo.Repository
	cipher cipher.AEAD
}

type storeModels struct {
	Providers []settings_domain.ModelProviderInput `json:"providers"`
	DefaultModel *settings_domain.ModelSelection `json:"defaultModel"`
}

// 创建ModelService实例
func NewModelService (
	repository *settings_repo.Repository,
	authRepository *auth_repo.Repository,
	encryptionKey string,
) (*ModelService, error) {
	aead, err := password_util.NewCipher(encryptionKey)
	if err != nil {
		return nil, err
	}

	return &ModelService{
		settings_repo: repository,
		auth_repo: authRepository,
		cipher: aead,
	}, nil
}

func (s *ModelService) Models(
	ctx context.Context,
	uid int64,
) (settings_domain.ModelsView, error) {
	if err := s.checkUser(ctx, uid); err != nil {
		return settings_domain.ModelsView{}, err
	}
	view := settings_domain.ModelsView{
		Providers: []settings_domain.ModelProviderView{},
	}

	record, err := s.settings_repo.Get(
		ctx,
		uid,
		settings_domain.ModelsKey,
	)
	if err != nil {
		return view, fmt.Errorf("读取模型配置失败: %w", err)
	}

	// 首次尚未配置，返回前面初始化好的空列表。
	if record.ID == 0 {
		return view, nil
	}

	key := []byte(fmt.Sprintf(
		"%d:%s",
		uid,
		settings_domain.ModelsKey,
	))
	plaintext, err := s.cipher.Open(
		nil,
		nil,
		record.Value,
		key,
	)
	if err != nil {
		return view, fmt.Errorf("模型解析失败: %w", err)
	}

	var stored storeModels

	if err := json.Unmarshal(plaintext, &stored); err != nil {
		return view, fmt.Errorf("模型配置解析失败: %w", err)
	}

	for _, provider := range stored.Providers {
		view.Providers = append(
			view.Providers,
			settings_domain.ModelProviderView{
				ModelProvider: provider.ModelProvider,
				Configured: provider.APIKey != "",
			},
		)
	}

	view.DefaultModel = stored.DefaultModel
	view.Version = record.Version

	return view, nil
}

func (s *ModelService) SaveModel(
	ctx context.Context,
	uid int64,
	input settings_domain.ModelsInput,
) (settings_domain.ModelsView, error) {
	view := settings_domain.ModelsView{
		Providers: []settings_domain.ModelProviderView{},
	}

	if err := s.checkUser(ctx, uid); err != nil {
		return view, err
	}
	if input.Version < 0 ||
		input.Providers == nil ||
		len(input.Providers) > 20 {
		return view, invalidModels("版本无效，或服务商数量超过 20 个")
	}

	record, err := s.settings_repo.Get(
		ctx, uid, settings_domain.ModelsKey,
	)
	if err != nil {
		return view, fmt.Errorf("读取原模型配置失败: %w", err)
	}
	if record.Version != input.Version {
		return view, settings_domain.ErrConflict
	}

	// 必须与 Models() 解密时使用的附加认证数据保持一致。
	aad := []byte(fmt.Sprintf("%d:%s", uid, settings_domain.ModelsKey))

	previous := storeModels{
		Providers: []settings_domain.ModelProviderInput{},
	}
	if record.ID != 0 {
		plaintext, err := s.cipher.Open(nil, nil, record.Value, aad)
		if err != nil {
			return view, fmt.Errorf("解密原模型配置失败: %w", err)
		}
		if err := json.Unmarshal(plaintext, &previous); err != nil {
			return view, fmt.Errorf("解析原模型配置失败: %w", err)
		}
		if previous.Providers == nil {
			return view, fmt.Errorf("原模型配置缺少服务商列表")
		}
	}

	oldProviders := make(map[string]settings_domain.ModelProviderInput)
	for _, provider := range previous.Providers {
		oldProviders[provider.ID] = provider
	}

	seen := make(map[string]bool)
	for i := range input.Providers {
		p := &input.Providers[i]
		p.BaseURL = strings.TrimRight(strings.TrimSpace(p.BaseURL), "/")
		p.APIKey = strings.TrimSpace(p.APIKey)

		if p.ID == "" {
			p.ID = strconv.FormatInt(idgen.Next(), 10)
		} else {
			old, exists := oldProviders[p.ID]
			if !exists {
				return view, invalidModels("服务商不存在，请刷新配置")
			}

			// 编辑时留空表示保留密钥；修改地址后必须重新填写。
			if p.APIKey == "" {
				if p.BaseURL != old.BaseURL {
					return view, invalidModels("修改接口地址后，请重新填写 API Key")
				}
				p.APIKey = old.APIKey
			}
		}

		if seen[p.ID] {
			return view, invalidModels("服务商 ID 重复")
		}
		seen[p.ID] = true
	}

	if err := validateModelsInput(&input); err != nil {
		return view, err
	}

	value, err := json.Marshal(storeModels{
		Providers:    input.Providers,
		DefaultModel: input.DefaultModel,
	})
	if err != nil {
		return view, fmt.Errorf("编码模型配置失败: %w", err)
	}

	// 当前 NewCipher 使用随机 nonce，由 Seal 自动生成并附加。
	encrypted := s.cipher.Seal(nil, nil, value, aad)

	saved, err := s.settings_repo.Save(
		ctx,
		uid,
		settings_domain.ModelsKey,
		encrypted,
		input.Version,
	)
	if err != nil {
		return view, err
	}

	// 返回本次保存的无密钥视图，避免再次读取时混入其他请求的更新。
	for _, provider := range input.Providers {
		view.Providers = append(
			view.Providers,
			settings_domain.ModelProviderView{
				ModelProvider: provider.ModelProvider,
				Configured:    provider.APIKey != "",
			},
		)
	}
	view.DefaultModel = input.DefaultModel
	view.Version = saved.Version

	return view, nil
}

// 校验用户是否存在
func (s *ModelService) checkUser(ctx context.Context, uid int64) error {
	return s.auth_repo.GetUserByUid(ctx, uid)
}
