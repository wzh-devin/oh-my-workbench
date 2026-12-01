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

type RunInput struct {
	RunID              string
	SessionID          string
	UserMessageID      string
	AssistantMessageID string
	Model              ModelSnapshot
	Context            []ContextMessage
	PromptVersion      string
	Deadline           time.Time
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
}

type RunRuntime interface {
	ExecuteRun(context.Context, RunInput, func(RunEvent) error) error
	CancelRun(context.Context, string) (bool, error)
}
