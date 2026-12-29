package agent

import (
	"encoding/json"
	"time"
)

type ReasoningCapability struct {
	Levels       []string `json:"levels"`
	DefaultLevel string   `json:"defaultLevel"`
}

// ModelCapabilities 仅公开列表所需的聊天配置，未声明的能力不作推断。
type ModelCapabilities struct {
	Streaming        *bool `json:"streaming,omitempty"`
	Reasoning        *bool `json:"reasoning,omitempty"`
	ParallelTools    *bool `json:"parallelTools,omitempty"`
	StructuredOutput *bool `json:"structuredOutput,omitempty"`
	PromptCache      *bool `json:"promptCache,omitempty"`
	Tools            *bool `json:"tools,omitempty"`
	Vision           *bool `json:"vision,omitempty"`
}

type ModelResponse struct {
	Capabilities   *ModelCapabilities   `json:"capabilities,omitempty"`
	ID             int64                `json:"id,string"`
	ProviderID     int64                `json:"providerId,string"`
	ModelID        string               `json:"modelId"`
	Name           string               `json:"name"`
	Enabled        bool                 `json:"enabled"`
	Status         string               `json:"status"`
	Version        int                  `json:"version"`
	ConfigRevision int                  `json:"configRevision"`
	Reasoning      *ReasoningCapability `json:"reasoning,omitempty"`
	// ContextWindow 是配置声明的上下文窗口（limits.context），0 表示未声明：Runtime 不按阈值压缩，只在供应商报告超窗时压缩。
	ContextWindow int64     `json:"contextWindow,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

type ModelDetailResponse struct {
	ModelResponse
	Config     json.RawMessage `json:"config"`
	Validation json.RawMessage `json:"validation"`
}

type CatalogModelResponse struct {
	ModelID string          `json:"modelId"`
	Name    string          `json:"name"`
	Config  json.RawMessage `json:"config"`
}
