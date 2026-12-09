package agent

import (
	common_req "github.com/devin/oh-my-workbench/api/internal/domain/req/common"
)

type SaveSessionRequest struct {
	ClientRequestID string `json:"clientRequestId" binding:"required,max=100"`
	WorkspaceID     *int64 `json:"workspaceId,string,omitempty" binding:"omitempty,gt=0"`
}

type ListSessionsRequest struct {
	common_req.CursorPageRequest
	Archived bool   `form:"archived"`
	Search   string `form:"search" binding:"max=200"`
}

type SessionDetailRequest struct {
	ID int64 `uri:"id" binding:"required,gt=0"`
	common_req.CursorPageRequest
}

type SessionIDRequest struct {
	ID int64 `uri:"id" binding:"required,gt=0"`
}

type CancelRunRequest struct {
	ID    int64 `uri:"id" binding:"required,gt=0"`
	RunID int64 `uri:"runId" binding:"required,gt=0"`
}

type MessageAttachmentRequest struct {
	Kind      string `json:"kind" binding:"required,oneof=file page"`
	Name      string `json:"name" binding:"required,max=200"`
	Path      string `json:"path,omitempty" binding:"omitempty,max=500"`
	Href      string `json:"href,omitempty" binding:"omitempty,max=2000"`
	MediaType string `json:"mediaType,omitempty" binding:"omitempty,max=120"`
	Content   string `json:"content,omitempty" binding:"omitempty,max=40000"`
	Size      int64  `json:"size,omitempty" binding:"omitempty,gte=0"`
}

type SendMessageRequest struct {
	ClientRequestID string                     `json:"clientRequestId" binding:"required,max=100"`
	ModelConfigID   int64                      `json:"modelConfigId,string" binding:"required,gt=0"`
	Text            string                     `json:"text" binding:"omitempty,max=8000"`
	Attachments     []MessageAttachmentRequest `json:"attachments,omitempty" binding:"omitempty,max=8,dive"`
	ApprovalMode    string                     `json:"approvalMode,omitempty" binding:"omitempty,oneof=ask auto full"`
	ReasoningEffort string                     `json:"reasoningEffort,omitempty" binding:"omitempty,oneof=off minimal low medium high xhigh"`
	PlanMode        bool                       `json:"planMode,omitempty"`
	PlanRunID       *int64                     `json:"planRunId,string,omitempty" binding:"omitempty,gt=0"`
	DiscardPlan     bool                       `json:"discardPlan,omitempty"`
}

type ResolveApprovalRequest struct {
	Approved bool   `json:"approved"`
	Reason   string `json:"reason" binding:"max=500"`
}
