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
	Archived bool `form:"archived"`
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

type SendMessageRequest struct {
	ClientRequestID string `json:"clientRequestId" binding:"required,max=100"`
	ModelConfigID   int64  `json:"modelConfigId,string" binding:"required,gt=0"`
	Text            string `json:"text" binding:"required,max=8000"`
	ApprovalMode    string `json:"approvalMode,omitempty" binding:"omitempty,oneof=ask auto full"`
	ReasoningEffort string `json:"reasoningEffort,omitempty" binding:"omitempty,oneof=off minimal low medium high xhigh"`
	PlanMode        bool   `json:"planMode,omitempty"`
	PlanRunID       *int64 `json:"planRunId,string,omitempty" binding:"omitempty,gt=0"`
	DiscardPlan     bool   `json:"discardPlan,omitempty"`
}

type ResolveApprovalRequest struct {
	Approved bool   `json:"approved"`
	Reason   string `json:"reason" binding:"max=500"`
}
