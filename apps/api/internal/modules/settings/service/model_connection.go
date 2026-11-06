package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	settings "github.com/devin/oh-my-workbench/api/internal/modules/settings/domain"
)

// TestModel 检查服务商的模型列表接口，返回本次获取的模型数量。
func (s *ModelService) TestModel(
	ctx context.Context,
	uid int64,
	input settings.ModelConnectionInput,
) (settings.ModelConnectionResult, error) {
	result := settings.ModelConnectionResult{}
	if err := s.checkUser(ctx, uid); err != nil {
		return result, err
	}

	input.BaseURL = strings.TrimRight(strings.TrimSpace(input.BaseURL), "/")
	if !validModelURL(input.BaseURL) {
		return result, invalidModels("请填写有效的 Base URL")
	}

	apiKey, err := s.connectionAPIKey(ctx, uid, input)
	if err != nil {
		return result, err
	}
	if !validModelText(apiKey, 4096) {
		return result, invalidModels("请填写有效的 API Key")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, input.BaseURL+"/models", nil)
	if err != nil {
		return result, invalidModels("接口地址无效")
	}
	req.Header.Set("Accept", "application/json")

	switch input.Protocol {
	case "openai-completions", "openai-responses":
		req.Header.Set("Authorization", "Bearer "+apiKey)
	case "anthropic-messages":
		req.Header.Set("x-api-key", apiKey)
		req.Header.Set("anthropic-version", "2023-06-01")
	default:
		return result, invalidModels("接口协议不支持")
	}

	client := &http.Client{
		Timeout: 10 * time.Second,
		// 避免跳转时将凭据带到其他地址。
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return result, fmt.Errorf("请求模型列表失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return result, fmt.Errorf("服务商返回 HTTP %d", resp.StatusCode)
	}

	var body struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	decoder := json.NewDecoder(io.LimitReader(resp.Body, 1<<20))
	if err := decoder.Decode(&body); err != nil || body.Data == nil {
		return result, fmt.Errorf("服务商未返回有效的模型列表")
	}
	result.ModelCount = len(body.Data)
	return result, nil
}

// connectionAPIKey 在编辑已有服务商且未填写新 Key 时读取原凭据。
func (s *ModelService) connectionAPIKey(
	ctx context.Context,
	uid int64,
	input settings.ModelConnectionInput,
) (string, error) {
	if apiKey := strings.TrimSpace(input.APIKey); apiKey != "" {
		return apiKey, nil
	}
	if input.ProviderID == "" {
		return "", invalidModels("请填写 API Key")
	}

	record, err := s.settings_repo.Get(ctx, uid, settings.ModelsKey)
	if err != nil {
		return "", fmt.Errorf("读取模型配置失败: %w", err)
	}
	if record.ID == 0 {
		return "", invalidModels("服务商不存在，请刷新配置")
	}

	aad := []byte(fmt.Sprintf("%d:%s", uid, settings.ModelsKey))
	plaintext, err := s.cipher.Open(nil, nil, record.Value, aad)
	if err != nil {
		return "", fmt.Errorf("解密模型配置失败: %w", err)
	}
	var stored storeModels
	if err := json.Unmarshal(plaintext, &stored); err != nil {
		return "", fmt.Errorf("解析模型配置失败: %w", err)
	}

	for _, provider := range stored.Providers {
		if provider.ID != input.ProviderID {
			continue
		}
		baseURL := strings.TrimRight(strings.TrimSpace(provider.BaseURL), "/")
		if baseURL != input.BaseURL {
			return "", invalidModels("修改接口地址后，请重新填写 API Key")
		}
		return provider.APIKey, nil
	}
	return "", invalidModels("服务商不存在，请刷新配置")
}
