package service

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	settings_domain "github.com/devin/oh-my-workbench/api/internal/modules/settings/domain"
)

func invalidModels(message string) error {
	return fmt.Errorf("%w：%s", settings_domain.ErrModelInvalid, message)
}

func validModelText(value string, max int) bool {
	return value != "" &&
		utf8.RuneCountInString(value) <= max &&
		!strings.ContainsFunc(value, unicode.IsControl)
}

func validModelURL(value string) bool {
	u, err := url.Parse(value)
	if err != nil || !validModelText(value, 2048) {
		return false
	}
	if (u.Scheme != "http" && u.Scheme != "https") ||
		u.Hostname() == "" || u.User != nil ||
		u.RawQuery != "" || u.ForceQuery ||
		strings.ContainsAny(value, "?#") {
		return false
	}

	if port := u.Port(); port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			return false
		}
	}

	for _, endpoint := range []string{
		"/chat/completions", "/responses", "/messages",
	} {
		if strings.HasSuffix(strings.TrimRight(u.Path, "/"), endpoint) {
			return false
		}
	}
	return true
}

func validateModelsInput(input *settings_domain.ModelsInput) error {
	defaultFound := input.DefaultModel == nil

	for i := range input.Providers {
		p := &input.Providers[i]
		p.Name = strings.TrimSpace(p.Name)

		switch p.Type {
		case "deepseek", "openai", "anthropic", "compatible":
		default:
			return invalidModels("服务商类型不支持")
		}

		switch p.Protocol {
		case "openai-completions", "openai-responses", "anthropic-messages":
		default:
			return invalidModels("接口协议不支持")
		}

		if !validModelText(p.Name, 80) {
			return invalidModels("服务商名称无效")
		}
		if !validModelURL(p.BaseURL) {
			return invalidModels("请填写有效的 Base URL，无需包含具体接口路径")
		}
		if p.APIKey == "" || len(p.APIKey) > 4096 ||
			strings.ContainsFunc(p.APIKey, unicode.IsControl) {
			return invalidModels("请填写有效的 API Key")
		}
		if len(p.Models) > 100 {
			return invalidModels("每个服务商最多配置 100 个模型")
		}
		if p.Models == nil {
			p.Models = []settings_domain.Model{}
		}

		seen := make(map[string]bool)
		for j := range p.Models {
			m := &p.Models[j]
			m.ID = strings.TrimSpace(m.ID)
			m.Name = strings.TrimSpace(m.Name)

			if !validModelText(m.ID, 200) ||
				strings.ContainsFunc(m.ID, unicode.IsSpace) ||
				!validModelText(m.Name, 100) || seen[m.ID] {
				return invalidModels("模型 ID 或名称无效，模型 ID 不得重复")
			}
			seen[m.ID] = true

			if (m.ContextWindow != nil && *m.ContextWindow <= 0) ||
				(m.MaxTokens != nil && *m.MaxTokens <= 0) ||
				(m.ContextWindow != nil && m.MaxTokens != nil &&
					*m.MaxTokens > *m.ContextWindow) {
				return invalidModels("模型上下文或输出上限无效")
			}

			inputs := make(map[string]bool)
			for _, kind := range m.Input {
				if (kind != "text" && kind != "image") || inputs[kind] {
					return invalidModels("模型输入类型无效或重复")
				}
				inputs[kind] = true
			}

			if input.DefaultModel != nil &&
				p.Enabled &&
				p.ID == input.DefaultModel.ProviderID &&
				m.ID == input.DefaultModel.ModelID {
				defaultFound = true
			}
		}
	}

	if !defaultFound {
		return invalidModels("默认模型不存在，或所属服务商未启用")
	}
	return nil
}