package agent

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
	"unicode"

	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
	"github.com/devin/oh-my-workbench/api/internal/shared/validation"
	"golang.org/x/net/http/httpguts"
)

// Config 保存配置实例，保留未知字段与整数精度；语义校验由业务层完成。
type Config map[string]json.RawMessage

const (
	OpenRouterPreset  = "openrouter"
	OpenRouterBaseURL = "https://openrouter.ai/api/v1"
	CodexPreset       = "codex"
	CodexProtocol     = "openai-codex-responses"
	CodexBaseURL      = "https://chatgpt.com/backend-api/codex"
	CodexAuthType     = "codex_oauth"
)

// KnownProtocol 只识别配置标识，实际调用仍由 Runtime 核验适配器支持。
func KnownProtocol(protocol string) bool {
	switch protocol {
	case "openai", "openai-responses", "anthropic", "gemini", "ollama", CodexProtocol:
		return true
	default:
		return false
	}
}

func ProviderExecutionConfig(raw json.RawMessage) (json.RawMessage, error) {
	return jsonconfig.Select(raw, "baseUrl", "defaultProtocol", "authType", "headers", "timeoutMs")
}

func ModelExecutionConfig(raw json.RawMessage) (json.RawMessage, error) {
	return jsonconfig.Select(raw, "protocol", "limits", "capabilities", "modalities", "defaults", "providerOptions")
}

func CredentialAAD(providerID int64) []byte {
	return []byte("agent-model-provider:" + strconv.FormatInt(providerID, 10))
}

func ValidateProvider(raw json.RawMessage, hasCredential bool) error {
	value, err := jsonconfig.Parse(raw)
	if err != nil {
		return err
	}
	baseURL := jsonconfig.String(value, "baseUrl")
	u, err := url.Parse(baseURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" ||
		u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery ||
		strings.IndexFunc(baseURL, unicode.IsSpace) >= 0 {
		return ErrInvalid
	}
	protocol := jsonconfig.String(value, "defaultProtocol")
	authType := jsonconfig.String(value, "authType")
	if !KnownProtocol(protocol) || (protocol == CodexProtocol) != (authType == CodexAuthType) {
		return ErrInvalid
	}
	switch authType {
	case CodexAuthType:
		// OAuth 凭据只用于固定的 Codex 端点，不允许附加请求头。
		if !hasCredential || baseURL != CodexBaseURL || len(value["headers"]) != 0 && !jsonconfig.IsNull(value["headers"]) {
			return ErrInvalid
		}
	case "api_key":
		if !hasCredential {
			return ErrInvalid
		}
	case "none":
		if hasCredential {
			return ErrInvalid
		}
	default:
		return ErrInvalid
	}
	// modelLimits 是该服务商下模型的默认 token 上限，模型未填写时继承。
	modelLimits, err := optionalObject(value, "modelLimits")
	if err != nil {
		return err
	}
	contextLimit, err := positiveInt(modelLimits, "context")
	if err != nil {
		return err
	}
	outputLimit, err := positiveInt(modelLimits, "output")
	if err != nil {
		return err
	}
	if contextLimit > 0 && outputLimit > contextLimit {
		return ErrInvalid
	}
	var timeout int64
	if json.Unmarshal(value["timeoutMs"], &timeout) != nil || timeout <= 0 || timeout > 300000 {
		return ErrInvalid
	}
	if raw, ok := value["headers"]; ok && !jsonconfig.IsNull(raw) {
		var headers map[string]string
		if json.Unmarshal(raw, &headers) != nil || headers == nil {
			return ErrInvalid
		}
		for name, content := range headers {
			if !httpguts.ValidHeaderFieldName(name) || !httpguts.ValidHeaderFieldValue(content) {
				return ErrInvalid
			}
			lower := strings.ToLower(name)
			if strings.Contains(lower, "authorization") || strings.Contains(lower, "cookie") ||
				strings.Contains(lower, "key") || strings.Contains(lower, "token") || strings.Contains(lower, "secret") ||
				lower == "host" || lower == "content-length" || lower == "transfer-encoding" || lower == "connection" {
				return ErrInvalid
			}
		}
	}
	// 凭据只能通过 credential 提交，不能进入公开的 config。
	for key := range value {
		switch strings.ToLower(key) {
		case "apikey", "api_key", "password", "secret", "token", "accesstoken", "access_token",
			"refreshtoken", "refresh_token", "idtoken", "id_token", "credential", "credentials":
			return ErrInvalid
		}
	}
	return nil
}

func optionalObject(value Config, key string) (Config, error) {
	raw, ok := value[key]
	if !ok || jsonconfig.IsNull(raw) {
		return Config{}, nil
	}
	return jsonconfig.Parse(raw)
}

func positiveInt(value Config, key string) (int64, error) {
	raw, ok := value[key]
	if !ok || jsonconfig.IsNull(raw) {
		return 0, nil
	}
	var number int64
	if json.Unmarshal(raw, &number) != nil || number <= 0 {
		return 0, ErrInvalid
	}
	return number, nil
}

// InheritLimits 返回补齐 token 上限的模型配置：模型 limits 未声明的 context、output 取服务商 modelLimits 的同名值。
// 继承只发生在读取时，不写回模型配置，因此修改服务商默认值会立即作用于所有未填写上限的模型。
func InheritLimits(modelConfig, providerConfig json.RawMessage) (json.RawMessage, error) {
	provider, err := jsonconfig.Parse(providerConfig)
	if err != nil {
		return nil, err
	}
	defaults, err := optionalObject(provider, "modelLimits")
	if err != nil {
		return nil, err
	}
	model, err := jsonconfig.Parse(modelConfig)
	if err != nil {
		return nil, err
	}
	limits, err := optionalObject(model, "limits")
	if err != nil {
		return nil, err
	}
	for _, key := range []string{"context", "output"} {
		if raw, ok := limits[key]; ok && !jsonconfig.IsNull(raw) {
			continue
		}
		if raw, ok := defaults[key]; ok && !jsonconfig.IsNull(raw) {
			limits[key] = raw
		}
	}
	if model["limits"], err = jsonconfig.Marshal(limits); err != nil {
		return nil, err
	}
	return jsonconfig.Marshal(model)
}

// ContextLimit 返回模型配置声明的 limits.context；未声明或配置无法解析时返回 0（窗口未知）。
// 已保存的配置都经过 ValidateModel，因此不会出现非正数。
func ContextLimit(raw json.RawMessage) int64 {
	value, err := jsonconfig.Parse(raw)
	if err != nil {
		return 0
	}
	limits, err := optionalObject(value, "limits")
	if err != nil {
		return 0
	}
	limit, _ := positiveInt(limits, "context")
	return limit
}

// ModelCapabilityFlags 列出可单独编辑的布尔能力，推理档位与协议扩展仍按执行配置校验。
func ModelCapabilityFlags() []string {
	return []string{"streaming", ModelCheckTools, "vision", "parallelTools", "reasoning", "structuredOutput", "promptCache"}
}

// ValidateModel 校验模型标识、显示名称及配置中已知字段的格式和取值。
func ValidateModel(modelID, name string, raw json.RawMessage) error {
	if !validation.ValidText(modelID, 255) || strings.IndexFunc(modelID, unicode.IsSpace) >= 0 || !validation.ValidText(name, 100) {
		return ErrInvalid
	}
	value, err := jsonconfig.Parse(raw)
	if err != nil {
		return err
	}
	if protocol, ok := value["protocol"]; ok && !jsonconfig.IsNull(protocol) && !KnownProtocol(jsonconfig.String(value, "protocol")) {
		return ErrInvalid
	}
	for _, key := range []string{"limits", "capabilities", "modalities", "defaults", "providerOptions", "pricing", "source"} {
		if _, err := optionalObject(value, key); err != nil {
			return err
		}
	}
	limits, _ := optionalObject(value, "limits")
	contextLimit, err := positiveInt(limits, "context")
	if err != nil {
		return err
	}
	if _, err := positiveInt(limits, "input"); err != nil {
		return err
	}
	outputLimit, err := positiveInt(limits, "output")
	if err != nil {
		return err
	}
	defaults, _ := optionalObject(value, "defaults")
	output, err := positiveInt(defaults, "maxOutputTokens")
	if err != nil {
		return err
	}
	if outputLimit > 0 && output > outputLimit || contextLimit > 0 && output > contextLimit {
		return ErrInvalid
	}
	for _, key := range []string{"temperature", "topP", "frequencyPenalty", "presencePenalty"} {
		if raw, ok := defaults[key]; ok && !jsonconfig.IsNull(raw) {
			var number float64
			if json.Unmarshal(raw, &number) != nil {
				return ErrInvalid
			}
			if key == "temperature" && (number < 0 || number > 2) ||
				key == "topP" && (number < 0 || number > 1) ||
				(key == "frequencyPenalty" || key == "presencePenalty") && (number < -2 || number > 2) {
				return ErrInvalid
			}
		}
	}
	for _, key := range []string{"topK", "reasoningBudget"} {
		if _, err := positiveInt(defaults, key); err != nil {
			return err
		}
	}
	if raw, ok := defaults["seed"]; ok && !jsonconfig.IsNull(raw) {
		var seed int64
		if json.Unmarshal(raw, &seed) != nil {
			return ErrInvalid
		}
	}
	if raw, ok := defaults["stop"]; ok && !jsonconfig.IsNull(raw) {
		var stops []string
		if json.Unmarshal(raw, &stops) != nil {
			return ErrInvalid
		}
		for _, stop := range stops {
			if stop == "" {
				return ErrInvalid
			}
		}
	}
	if raw, ok := defaults["reasoningEffort"]; ok && !jsonconfig.IsNull(raw) && jsonconfig.String(defaults, "reasoningEffort") == "" {
		return ErrInvalid
	}
	capabilities, _ := optionalObject(value, "capabilities")
	for _, key := range ModelCapabilityFlags() {
		if raw, ok := capabilities[key]; ok && !jsonconfig.IsNull(raw) {
			var enabled bool
			if json.Unmarshal(raw, &enabled) != nil {
				return ErrInvalid
			}
		}
	}
	if raw, ok := capabilities["reasoningEfforts"]; ok && !jsonconfig.IsNull(raw) {
		var levels []string
		if json.Unmarshal(raw, &levels) != nil {
			return ErrInvalid
		}
		for _, level := range levels {
			if !validation.ValidText(level, 32) {
				return ErrInvalid
			}
		}
	}
	modalities, _ := optionalObject(value, "modalities")
	for _, key := range []string{"input", "output"} {
		if raw, ok := modalities[key]; ok && !jsonconfig.IsNull(raw) {
			var names []string
			if json.Unmarshal(raw, &names) != nil {
				return ErrInvalid
			}
			for _, name := range names {
				if !validation.ValidText(name, 64) {
					return ErrInvalid
				}
			}
		}
	}
	return nil
}
