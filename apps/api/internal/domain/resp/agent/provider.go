package agent

import (
	"encoding/json"
	"time"
)

type ProviderResponse struct {
	ID                   int64     `json:"id,string"`
	PresetID             string    `json:"presetId"`
	Name                 string    `json:"name"`
	Enabled              bool      `json:"enabled"`
	CredentialConfigured bool      `json:"credentialConfigured"`
	Version              int       `json:"version"`
	ConfigRevision       int       `json:"configRevision"`
	CreatedAt            time.Time `json:"createdAt"`
	UpdatedAt            time.Time `json:"updatedAt"`
}

type ProviderDetailResponse struct {
	ProviderResponse
	Config     json.RawMessage `json:"config"`
	Validation json.RawMessage `json:"validation"`
}
