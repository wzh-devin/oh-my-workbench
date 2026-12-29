package agent

import (
	"context"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
)

// ContextFile retains the original attachment metadata in the API, never a path supplied by a tool.
type ContextFile struct {
	Name, Path, MediaType, SHA256, Content string
	Size                                   int64
}

// ContextPart keeps file references private to Go. The Runtime receives text, tool excerpts and the referenced app ID.
type ContextPart struct {
	AppID      string
	File       *ContextFile
	Type       string
	Text       string
	ToolName   string
	ArgsJSON   string
	Output     string
	IsError    bool
	ToolStatus string
}

// ContextMessage 是一条历史或当前消息；Status 记录历史助手消息的终态，供 Runtime 标注未正常完成的轮次。
type ContextMessage struct {
	ID     string
	Seq    int64
	Role   string
	Status string
	Parts  []ContextPart
}

// ContextCheckpoint is a session's compaction boundary: messages up to SummarySeq are replaced by Summary,
// and tool outputs up to MaskSeq are omitted. Both sequences only move forward.
type ContextCheckpoint struct {
	SummarySeq int64  `json:"summarySeq"`
	Summary    string `json:"summary,omitempty"`
	MaskSeq    int64  `json:"maskSeq"`
}

// WorkspaceBinding 携带单次 Run 绑定的工作区文件面、可选沙箱清单和执行端点。
type WorkspaceBinding struct {
	Inventory      *appaction.Action
	WorkspaceID    string
	RootKey        string
	StorageBaseURL string
	StorageToken   string
	SandboxBaseURL string
	SandboxToken   string
}

// AppTool 是仅在当前 Run 有效的模型工具定义。
type AppTool struct {
	Name, AppMode, Description, ParametersJSON string
	OnLoad, Preload, ReadOnly                  bool
}

// AppDirectoryEntry describes granted operations without exposing callable definitions.
type AppDirectoryEntry struct {
	AppID, Name string
	Operations  []string
}

// AppManifest groups the instructions and actions of one app the conversation referenced.
type AppManifest struct {
	AppID, Instructions string
	Tools               []AppTool
}

// SkillManifest carries the facts of one installed skill; the runtime renders the model-facing text around them.
type SkillManifest struct {
	ID, Name, Description, Source, Version, Digest, Dir, Instructions string
	// Files lists the bundled files ReadMode can return, SKILL.md first.
	Files      []string
	ReadMode   string
	Referenced bool
}

// MCPTool is one granted tool of a remote MCP server; ReadOnly marks a tool granted without approval.
type MCPTool struct {
	Name, AppMode, Description, ParametersJSON string
	ReadOnly                                   bool
}

// MCPServerManifest carries one available MCP server and its granted tools.
type MCPServerManifest struct {
	ID, Name, Host, Source string
	Tools                  []MCPTool
}

type RunInput struct {
	AppStatusJSON       string
	AppInspection       *appaction.Action
	AppManagement       *appaction.Action
	AppCreation         *appaction.Action
	AppPublication      *appaction.Action
	AwaitAppPublication bool
	AppDirectory        []AppDirectoryEntry
	Apps                []AppManifest
	Skills              []SkillManifest
	MCPServers          []MCPServerManifest
	// InvokeApp dispatches app, skill, MCP and sandbox inventory requests under the run policy.
	InvokeApp          func(ctx context.Context, callID, appMode, args string) (modelData, receipt string, err error)
	RunID              string
	SessionID          string
	UserMessageID      string
	AssistantMessageID string
	Model              ModelSnapshot
	Context            []ContextMessage
	Checkpoint         ContextCheckpoint
	// LastContextTokens is the real size of the session's last model call with this model config; 0 when unknown.
	LastContextTokens int64
	// HistoryTruncated reports that the history limits dropped messages after the checkpoint.
	HistoryTruncated bool
	// SaveCheckpoint persists a checkpoint the Runtime moved during the run.
	SaveCheckpoint func(ctx context.Context, checkpoint ContextCheckpoint) error
	PromptVersion  string
	Deadline       time.Time
	ApprovalMode   string
	PlanMode       bool
	PlanSteps      []string
	Workspace      *WorkspaceBinding
	// AcquireSandbox 在 Node Runtime 首次执行命令工具时通过双向 gRPC 控制帧按需调用。
	AcquireSandbox func(ctx context.Context, workspaceID, rootKey string) (baseURL, token string, err error)
	// RequestApproval 在 Node Runtime 执行高危工具前通过双向 gRPC 控制帧挂起等待用户审批。
	RequestApproval func(ctx context.Context, approvalID, toolCallID, toolName, argsJSON string) (approved bool, reason string, err error)
	// RecordTraceSpan 接收 Runtime 旁路上报的执行追踪节点；内部错误不得中断主 Run。
	RecordTraceSpan func(ctx context.Context, span TraceSpanEvent)
}

// TraceSpanEvent 承载一次来自 Runtime 控制帧的结构化 Trace Span 数据。
type TraceSpanEvent struct {
	SpanID           string
	ParentSpanID     string
	Phase            string
	TurnIndex        int
	Lane             string
	Kind             string
	Name             string
	Status           string
	StartedAtUnixMs  int64
	EndedAtUnixMs    int64
	TTFTMs           int64
	Summary          string
	AttrsJSON        []byte
	PayloadJSON      []byte
	SystemPromptJSON []byte
	ToolSchemasJSON  []byte
}

type RunEvent struct {
	RunID        string
	Seq          int64
	Type         string
	PartIndex    int32
	Text         string
	InputTokens  int64
	OutputTokens int64
	CacheRead    int64
	CacheWrite   int64
	// ContextWindow 是 Runtime 本次模型调用使用的上下文窗口，0 表示旧版 Runtime 未提供。
	ContextWindow int64
	FinishReason  string
	Code          string
	Message       string
	ToolCallID    string
	ToolName      string
	ToolArgs      string
	ToolChunk     string
	ToolOutput    string
	ToolIsError   bool
	PlanStep      int
	StepStatus    string
}

type RunRuntime interface {
	ExecuteRun(context.Context, RunInput, func(RunEvent) error) error
	CancelRun(context.Context, string) (bool, error)
}
