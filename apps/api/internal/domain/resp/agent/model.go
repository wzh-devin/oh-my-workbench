package agent

import (
	"encoding/json"
	"time"
)

type ReasoningCapability struct {
	Levels       []string `json:"levels"`
	DefaultLevel string   `json:"defaultLevel"`
}

type ModelResponse struct {
	ID             int64                `json:"id,string"`
	ProviderID     int64                `json:"providerId,string"`
	ModelID        string               `json:"modelId"`
	Name           string               `json:"name"`
	Enabled        bool                 `json:"enabled"`
	Status         string               `json:"status"`
	Version        int                  `json:"version"`
	ConfigRevision int                  `json:"configRevision"`
	Reasoning      *ReasoningCapability `json:"reasoning,omitempty"`
	CreatedAt      time.Time            `json:"createdAt"`
	UpdatedAt      time.Time            `json:"updatedAt"`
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
