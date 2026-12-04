package agent

import (
	"encoding/json"
	"time"

	common_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/common"
)

type SessionResponse struct {
	ID          int64           `json:"id,string"`
	WorkspaceID *int64          `json:"workspaceId,string,omitempty"`
	Title       string          `json:"title"`
	Version     int             `json:"version"`
	Config      json.RawMessage `json:"config"`
	ArchivedAt  *time.Time      `json:"archivedAt,omitempty"`
	CreatedAt   time.Time       `json:"createdAt"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

type SessionDetailResponse struct {
	Session     SessionResponse                                 `json:"session"`
	Messages    common_resp.CursorPageResponse[MessageResponse] `json:"messages"`
	ActiveRun   *ActiveRunResponse                              `json:"activeRun"`
	SnapshotSeq int64                                           `json:"snapshotSeq,string"`
	// EventSeq 是最新页快照已包含的事件水位，用于接续 SSE。
	EventSeq         int64  `json:"eventSeq,string"`
	PendingPlanRunID *int64 `json:"pendingPlanRunId,string,omitempty"`
}

type MessageResponse struct {
	ID         int64                 `json:"id,string"`
	RunID      int64                 `json:"runId,string"`
	MessageSeq int64                 `json:"messageSeq,string"`
	Role       string                `json:"role"`
	Status     string                `json:"status"`
	Parts      []MessagePartResponse `json:"parts"`
	DurationMs int64                 `json:"durationMs,omitempty"`
	IsPlan     bool                  `json:"isPlan,omitempty"`
	PlanSteps  []PlanStepResponse    `json:"planSteps,omitempty"`
	ErrorCode  string                `json:"errorCode,omitempty"`
	CreatedAt  time.Time             `json:"createdAt"`
	UpdatedAt  time.Time             `json:"updatedAt"`
}

type PlanStepResponse struct {
	Title  string `json:"title"`
	Status string `json:"status"`
}

type MessagePartResponse struct {
	Type       string  `json:"type"`
	Text       *string `json:"text,omitempty"`
	Name       string  `json:"name,omitempty"`
	Path       string  `json:"path,omitempty"`
	Href       string  `json:"href,omitempty"`
	MediaType  string  `json:"mediaType,omitempty"`
	Size       int64   `json:"size,omitempty"`
	ToolCallID string  `json:"toolCallId,omitempty"`
	ToolName   string  `json:"toolName,omitempty"`
	PlanStep   int     `json:"planStep,omitempty"`
	ArgsJSON   string  `json:"argsJson,omitempty"`
	Output     string  `json:"output,omitempty"`
	IsError    bool    `json:"isError,omitempty"`
	Status     string  `json:"status,omitempty"`
}

type ActiveRunResponse struct {
	ID              int64                    `json:"id,string"`
	InputMessageID  int64                    `json:"inputMessageId,string"`
	Status          string                   `json:"status"`
	CreatedAt       time.Time                `json:"createdAt"`
	PendingApproval *PendingApprovalResponse `json:"pendingApproval,omitempty"`
	PlanMode        bool                     `json:"planMode,omitempty"`
}

// PendingApprovalResponse 允许会话切回后继续处理活动 Run 的待审批项。
type PendingApprovalResponse struct {
	ID         string `json:"id"`
	ToolCallID string `json:"toolCallId"`
	ToolName   string `json:"toolName"`
	ArgsJSON   string `json:"argsJson,omitempty"`
}
