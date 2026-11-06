package domain

const ModelsKey = "agent.models"

type Model struct {
	ID   string `json:"id"`
	Name string `json:"name"`

	ContextWindow *int  `json:"contextWindow,omitempty"`
	MaxTokens     *int  `json:"maxTokens,omitempty"`
	Reasoning     *bool `json:"reasoning,omitempty"`

	Input []string `json:"input,omitempty"`
}

type ModelProvider struct {
	ID       string  `json:"id"`
	Type     string  `json:"type"`
	Protocol string  `json:"protocol"`
	Name     string  `json:"name"`
	BaseURL  string  `json:"baseUrl"`
	Enabled  bool    `json:"enabled"`
	Models   []Model `json:"models"`
}

type ModelProviderInput struct {
	ModelProvider
	APIKey string `json:"apiKey,omitempty"`
}

// ModelProviderView 不嵌入输入类型，保证响应模型中没有密钥字段。
type ModelProviderView struct {
	ModelProvider
	Configured bool `json:"configured"`
}

type ModelSelection struct {
	ProviderID string `json:"providerId"`
	ModelID    string `json:"modelId"`
}

type ModelsInput struct {
	Providers    []ModelProviderInput `json:"providers"`
	DefaultModel *ModelSelection      `json:"defaultModel"`
	Version      int                  `json:"version"`
}

type ModelsView struct {
	Providers    []ModelProviderView `json:"providers"`
	DefaultModel *ModelSelection     `json:"defaultModel"`
	Version      int                 `json:"version"`
}

type ModelConnectionInput struct {
	ProviderID string `json:"providerId,omitempty"`
	Type       string `json:"type"`
	Protocol   string `json:"protocol"`
	BaseURL    string `json:"baseUrl"`
	APIKey     string `json:"apiKey,omitempty"`
}

type ModelConnectionResult struct {
	ModelCount int `json:"modelCount"`
}

// 配置Server -> Runtime的数据交互格式
type RuntimeModelConfig struct {
	ProviderID string `json:"providerId"`
	ProviderType string `json:"providerType"`
	Protocol string `json:"protocol"`
	BaseURL string `json:"baseUrl"`
	ApiKey string `json:"apiKey"`
	Model Model `json:"model"`
}
