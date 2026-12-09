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
	// Usage 是会话全部 Run 的累计用量；尚无消耗时为 nil。只在首页快照中提供。
	Usage *SessionUsageResponse `json:"usage,omitempty"`
}

// UsageResponse 是单次回复（Run）的用量。四类 token 为全部模型调用累计，InputTokens 不含缓存部分；
// ContextTokens 为最后一次调用的提示与输出，ContextWindow 为 0 表示窗口未知。
type UsageResponse struct {
	InputTokens      int64  `json:"inputTokens"`
	OutputTokens     int64  `json:"outputTokens"`
	CacheReadTokens  int64  `json:"cacheReadTokens"`
	CacheWriteTokens int64  `json:"cacheWriteTokens"`
	ContextTokens    int64  `json:"contextTokens"`
	ContextWindow    int64  `json:"contextWindow"`
	ModelCalls       int64  `json:"modelCalls"`
	ModelConfigID    string `json:"modelConfigId,omitempty"`
}

// SessionUsageResponse 是会话内全部 Run 的累计 token 消耗。
type SessionUsageResponse struct {
	InputTokens      int64 `json:"inputTokens"`
	OutputTokens     int64 `json:"outputTokens"`
	CacheReadTokens  int64 `json:"cacheReadTokens"`
	CacheWriteTokens int64 `json:"cacheWriteTokens"`
	ModelCalls       int64 `json:"modelCalls"`
}

// ModelUsageResponse 是单个模型在全部会话中的累计用量；模型配置已删除时 Name 回退为 ModelID。
type ModelUsageResponse struct {
	ModelConfigID string `json:"modelConfigId"`
	ModelID       string `json:"modelId"`
	Name          string `json:"name"`
	SessionUsageResponse
}

// UsageSummaryResponse 是全部会话的累计用量与按模型拆分的构成，Models 按总消耗降序。
type UsageSummaryResponse struct {
	Total  SessionUsageResponse `json:"total"`
	Models []ModelUsageResponse `json:"models"`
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
	Usage      *UsageResponse        `json:"usage,omitempty"`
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
