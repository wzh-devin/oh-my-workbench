package agent

// 模型可用性状态枚举。
const (
	ModelStatusReady = "ready"
	ModelCheckTools  = "tools"
)

// Run 生命周期状态枚举。
const (
	RunStatusPending     = "pending"
	RunStatusRunning     = "running"
	RunStatusCompleted   = "completed"
	RunStatusFailed      = "failed"
	RunStatusCancelled   = "cancelled"
	RunStatusInterrupted = "interrupted"
)

// 消息角色枚举。
const (
	MessageRoleUser      = "user"
	MessageRoleAssistant = "assistant"
)

// 消息状态枚举。
const (
	MessageStatusPending     = "pending"
	MessageStatusStreaming   = "streaming"
	MessageStatusCompleted   = "completed"
	MessageStatusFailed      = "failed"
	MessageStatusCancelled   = "cancelled"
	MessageStatusInterrupted = "interrupted"
)

// 消息片段类型枚举。
const (
	PartTypeText          = "text"
	PartTypeFile          = "file"
	PartTypeTextFile      = "text_file"
	PartTypePageReference = "page_reference"
	PartTypeToolCall      = "tool_call"
)

// 发送消息附件类别枚举。
const (
	AttachmentKindFile = "file"
	AttachmentKindPage = "page"
	AttachmentKindApp  = "app"
)

// 工具审批模式。未指定时按请求批准执行。
const (
	ApprovalAuto = "auto"
	ApprovalFull = "full"
)

// Node Runtime 流式事件类型枚举。
const (
	RuntimeEventStarted       = "started"
	RuntimeEventTextDelta     = "text_delta"
	RuntimeEventMessageEnd    = "message_end"
	RuntimeEventUsage         = "usage"
	RuntimeEventCompleted     = "completed"
	RuntimeEventFailed        = "failed"
	RuntimeEventCancelled     = "cancelled"
	RuntimeEventToolStart     = "tool_start"
	RuntimeEventToolPreparing = "tool_preparing"
	RuntimeEventToolUpdate    = "tool_update"
	RuntimeEventToolEnd       = "tool_end"
	RuntimeEventPlanStep      = "plan_step"
)

// Run 失败与中断错误码枚举。
const (
	RunErrorCodeInterrupted = "RUNTIME_INTERRUPTED"
	RunErrorCodeTimeout     = "RUN_TIMEOUT"
	// RunErrorCodeContextTooLarge 由 Runtime 在当前输入本身超出模型上下文窗口时返回。
	RunErrorCodeContextTooLarge = "CONTEXT_TOO_LARGE"
)

// IsRunActive 判断 Run 是否仍处于未终结的活动状态。
func IsRunActive(status string) bool {
	return status == RunStatusPending || status == RunStatusRunning
}

// SSE事件枚举
const (
	SSEEventRunStarted           = "run.started"
	SSEEventMessageDelta         = "message.delta"
	SSEEventRunCompleted         = "run.completed"
	SSEEventRunFailed            = "run.failed"
	SSEEventRunCancelled         = "run.cancelled"
	SSEEventRunInterrupted       = "run.interrupted"
	SSEEventToolStart            = "tool.start"
	SSEEventToolPreparing        = "tool.preparing"
	SSEEventToolUpdate           = "tool.update"
	SSEEventToolEnd              = "tool.end"
	SSEEventToolApprovalRequired = "tool.approval_required"
	SSEEventToolApprovalResolved = "tool.approval_resolved"
	SSEEventPlanStep             = "plan.step"
)
