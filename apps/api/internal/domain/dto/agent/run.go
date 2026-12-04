package agent

import (
	"context"
	"time"
)

type ContextPart struct {
	Type string
	Text string
}

type ContextMessage struct {
	ID    string
	Role  string
	Parts []ContextPart
}

// WorkspaceBinding 携带单次 Run 绑定的工作区文件面与可选直连沙箱信息。
type WorkspaceBinding struct {
	WorkspaceID    string
	RootKey        string
	StorageBaseURL string
	StorageToken   string
	SandboxBaseURL string
	SandboxToken   string
}

type RunInput struct {
	RunID              string
	SessionID          string
	UserMessageID      string
	AssistantMessageID string
	Model              ModelSnapshot
	Context            []ContextMessage
	PromptVersion      string
	Deadline           time.Time
	ApprovalMode       string
	PlanMode           bool
	PlanSteps          []string
	Workspace          *WorkspaceBinding
	// AcquireSandbox 在 Node Runtime 首次执行命令工具时通过双向 gRPC 控制帧按需调用。
	AcquireSandbox func(ctx context.Context, workspaceID, rootKey string) (baseURL, token string, err error)
	// RequestApproval 在 Node Runtime 执行高危工具前通过双向 gRPC 控制帧挂起等待用户审批。
	RequestApproval func(ctx context.Context, approvalID, toolCallID, toolName, argsJSON string) (approved bool, reason string, err error)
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
	FinishReason string
	Code         string
	Message      string
	ToolCallID   string
	ToolName     string
	ToolArgs     string
	ToolChunk    string
	ToolOutput   string
	ToolIsError  bool
	PlanStep     int
	StepStatus   string
}

type RunRuntime interface {
	ExecuteRun(context.Context, RunInput, func(RunEvent) error) error
	CancelRun(context.Context, string) (bool, error)
}
