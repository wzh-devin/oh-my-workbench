package agent

import agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"

type CredentialRequest struct {
	Operation string `json:"operation" binding:"required,oneof=keep replace clear"`
	APIKey    string `json:"apiKey"`
}

type SaveProviderRequest struct {
	PresetID   string              `json:"presetId" binding:"required,max=64"`
	Name       string              `json:"name" binding:"required,max=100"`
	Enabled    *bool               `json:"enabled"`
	Config     agent_domain.Config `json:"config" binding:"required"`
	Credential *CredentialRequest  `json:"credential"`
}

type ProviderPatchRequest struct {
	PresetID *string             `json:"presetId" binding:"omitempty,min=1,max=64"`
	Name     *string             `json:"name" binding:"omitempty,min=1,max=100"`
	Enabled  *bool               `json:"enabled"`
	Config   agent_domain.Config `json:"config"`
}

type UpdateProviderRequest struct {
	ID         int64                 `json:"id,string" binding:"required,min=1"`
	Version    int                   `json:"version" binding:"required,min=1"`
	Patch      *ProviderPatchRequest `json:"patch" binding:"required"`
	Credential *CredentialRequest    `json:"credential"`
}

// ID 缺失表示测试草稿；已保存连接仍需由业务层核验版本和权限。
type TestProviderRequest struct {
	ID         *int64              `json:"id,string" binding:"omitempty,min=1"`
	Version    *int                `json:"version" binding:"omitempty,min=1"`
	Config     agent_domain.Config `json:"config" binding:"required"`
	Credential *CredentialRequest  `json:"credential"`
}
