package agent

import agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"

type SaveModelRequest struct {
	ProviderID        int64               `json:"providerId,string" binding:"required,min=1"`
	ModelID           string              `json:"modelId" binding:"required,max=255"`
	Name              string              `json:"name" binding:"required,max=100"`
	Enabled           *bool               `json:"enabled"`
	Config            agent_domain.Config `json:"config" binding:"required"`
	VerificationToken string              `json:"verificationToken" binding:"required"`
}

type ModelPatchRequest struct {
	ProviderID *int64              `json:"providerId,string" binding:"omitempty,min=1"`
	ModelID    *string             `json:"modelId" binding:"omitempty,min=1,max=255"`
	Name       *string             `json:"name" binding:"omitempty,min=1,max=100"`
	Enabled    *bool               `json:"enabled"`
	Config     agent_domain.Config `json:"config"`
}

type UpdateModelRequest struct {
	ID                int64              `json:"id,string" binding:"required,min=1"`
	Version           int                `json:"version" binding:"required,min=1"`
	Patch             *ModelPatchRequest `json:"patch" binding:"required"`
	VerificationToken string             `json:"verificationToken"`
}

type TestModelRequest struct {
	ID         *int64              `json:"id,string" binding:"omitempty,min=1"`
	Version    *int                `json:"version" binding:"omitempty,min=1"`
	ProviderID int64               `json:"providerId,string" binding:"required,min=1"`
	ModelID    string              `json:"modelId" binding:"required,max=255"`
	Config     agent_domain.Config `json:"config" binding:"required"`
	Checks     []string            `json:"checks" binding:"required,min=1,max=4,dive,oneof=generation streaming tools vision"`
}
