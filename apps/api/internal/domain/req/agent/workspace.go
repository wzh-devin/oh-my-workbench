package agent

import agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"

// WorkspaceProviderRequest 同时表示尚未保存的连接和带版本的已保存连接草稿。
type WorkspaceProviderRequest struct {
	ID         *int64              `json:"id,string" binding:"omitempty,min=1"`
	Version    *int                `json:"version" binding:"omitempty,min=1"`
	PresetID   string              `json:"presetId" binding:"required,max=64"`
	Name       string              `json:"name" binding:"required,max=100"`
	Enabled    *bool               `json:"enabled"`
	Config     agent_domain.Config `json:"config" binding:"required"`
	Credential *CredentialRequest  `json:"credential"`
}

type WorkspaceModelRequest struct {
	ID      *int64              `json:"id,string" binding:"omitempty,min=1"`
	Version *int                `json:"version" binding:"omitempty,min=1"`
	ModelID string              `json:"modelId" binding:"required,max=255"`
	Name    string              `json:"name" binding:"required,max=100"`
	Enabled *bool               `json:"enabled"`
	Config  agent_domain.Config `json:"config"`
	Checks  []string            `json:"checks" binding:"omitempty,max=4,dive,oneof=generation streaming tools vision"`
	Verify  bool                `json:"verify"`
}

type SaveWorkspaceRequest struct {
	Provider WorkspaceProviderRequest `json:"provider" binding:"required"`
	Models   []WorkspaceModelRequest  `json:"models" binding:"max=50,dive"`
	Removed  []DeleteItemRequest      `json:"removed" binding:"max=50,dive"`
}

type TestWorkspaceModelRequest struct {
	Provider WorkspaceProviderRequest `json:"provider" binding:"required"`
	Model    WorkspaceModelRequest    `json:"model" binding:"required"`
}
