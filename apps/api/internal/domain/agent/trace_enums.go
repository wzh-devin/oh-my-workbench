package agent

// Trace 泳道分类枚举。
const (
	TraceLaneInput   = "input"
	TraceLaneModel   = "model"
	TraceLaneTool    = "tool"
	TraceLaneControl = "control"
)

// Trace 节点类型枚举。
const (
	TraceKindContextAssemble = "context.assemble"
	TraceKindCompaction      = "compaction"
	TraceKindLLMCall         = "llm.call"
	TraceKindToolCall        = "tool.call"
	TraceKindToolApproval    = "tool.approval"
	TraceKindPlanStep        = "plan.step"
	// TraceKindRun 是每个 Run 唯一的根节点，由 Go 在首个 Span 到达时创建、在 Run 终结时收敛。
	TraceKindRun = "run"
	// TraceKindEvent 是零时长事件，如模型流空闲超时。
	TraceKindEvent = "event"
)

// Trace 节点严重级别枚举，对齐 Langfuse observation level；Span 属性未声明时按状态推导。
const (
	TraceLevelDebug   = "debug"
	TraceLevelDefault = "default"
	TraceLevelWarning = "warning"
	TraceLevelError   = "error"
)

// Trace 工具结局枚举中由 Go 判定的取值；其余取值由 Runtime 上报。
const (
	TraceToolOutcomeRejected       = "rejected"
	TraceToolOutcomePlanModeDenied = "plan_mode_denied"
)

// Trace 控制帧阶段枚举。
const (
	TracePhaseStart  = "start"
	TracePhaseUpdate = "update"
	TracePhaseEnd    = "end"
)

// Trace 节点状态枚举。running 之外均为终态；interrupted 表示 Span 随 Run 终结或进程失联被收敛。
const (
	TraceStatusRunning     = "running"
	TraceStatusOK          = "ok"
	TraceStatusError       = "error"
	TraceStatusCancelled   = "cancelled"
	TraceStatusInterrupted = "interrupted"
)

// Trace 去重 Blob 类型枚举。
const (
	TraceBlobSystemPrompt = "system_prompt"
	TraceBlobToolSchemas  = "tool_schemas"
)

// Trace 评分名称（对齐 Langfuse Scores）：user_feedback 取 0/1（没帮助/有帮助），quality 取 1–5。
const (
	TraceScoreUserFeedback = "user_feedback"
	TraceScoreQuality      = "quality"
)

// TraceScoreSourceUser 表示评分由用户在 Trace 工作台提交。
const TraceScoreSourceUser = "user"

// TraceSettingsKey 是 Trace 成本告警阈值在系统设置表中的全局键。
const TraceSettingsKey = "agent.trace.settings"
