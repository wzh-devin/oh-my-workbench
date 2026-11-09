package service

import (
	"context"
	"encoding/json"
	"fmt"

	settings_domain "github.com/devin/oh-my-workbench/api/internal/modules/settings/domain"
)

// 读取Runtime所需要的模型
func (s *ModelService) GetRuntimeModel(
	ctx context.Context,
	uid int64,
	selection *settings_domain.ModelSelection,
) (settings_domain.RuntimeModelConfig, error) {
	var result settings_domain.RuntimeModelConfig

	if err := s.checkUser(ctx, uid); err != nil {
		return result, err
	}

	record, err := s.settings_repo.Get(ctx, uid, settings_domain.ModelsKey)
	if err != nil || record.ID <= 0 {
		return result, fmt.Errorf("模型配置读取失败")
	}

	aad := []byte(fmt.Sprintf("%d:%s", uid, settings_domain.ModelsKey))
	plaintext, err := s.cipher.Open(nil, nil, record.Value, aad)
	var stored storeModels
	if err != nil || json.Unmarshal(plaintext, &stored) != nil {
		return result, fmt.Errorf("模型解密失败")
	}

	if selection == nil {
		selection = stored.DefaultModel
	}
	if selection == nil {
		return result, invalidModels("请先选择或配置默认模型")
	}

	for _, provider := range stored.Providers {
		if provider.ID != selection.ProviderID {
			continue
		}

		if !provider.Enabled || provider.APIKey == "" {
			return result, invalidModels("模型配置不完整，请检查模型ApiKey")
		}

		for _, model := range provider.Models {
			if model.ID == selection.ModelID {
				return settings_domain.RuntimeModelConfig{
					ProviderID:   provider.ID,
					ProviderType: provider.Type,
					Protocol:     provider.Protocol,
					BaseURL:      provider.BaseURL,
					ApiKey:       provider.APIKey,
					Model:        model,
				}, nil
			}
		}

		return result, invalidModels("模型不存在")
	}

	return result, invalidModels("服务商不存在")
}