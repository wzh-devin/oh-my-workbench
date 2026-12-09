package chat

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
)

const (
	runFinishGrace   = 10 * time.Second
	orphanedRunGrace = 10 * time.Second
	deltaFlushDelay  = 50 * time.Millisecond
	deltaFlushBytes  = 128
)

type storedEventPayload struct {
	MessageID    string `json:"messageId,omitempty"`
	Text         string `json:"text,omitempty"`
	FinishReason string `json:"finishReason,omitempty"`
	ErrorCode    string `json:"errorCode,omitempty"`
	DurationMs   int64  `json:"durationMs,omitempty"`
	ApprovalID   string `json:"approvalId,omitempty"`
	ToolCallID   string `json:"toolCallId,omitempty"`
	ToolName     string `json:"toolName,omitempty"`
	ArgsJSON     string `json:"argsJson,omitempty"`
	Chunk        string `json:"chunk,omitempty"`
	Output       string `json:"output,omitempty"`
	IsError      bool   `json:"isError,omitempty"`
	PlanReady    bool   `json:"planReady,omitempty"`
	PlanStep     int    `json:"step,omitempty"`
	StepStatus   string `json:"stepStatus,omitempty"`
	// Usage 只出现在终态事件中，让页面无需重新拉取快照即可更新用量。
	Usage *agent_resp.UsageResponse `json:"usage,omitempty"`
}

// runExecutor 是进程内唯一的 Run 调度与执行者：按并发上限排队启动 Run，
// 负责流式事件落盘、唤醒 SSE 订阅者、终态收敛及启动时的遗留恢复。调度方法见 scheduler.go。
type runExecutor struct {
	repository *repository.Store
	runtime    agent_dto.RunRuntime
	hub        *eventHub
	approvals  *approvalHub

	// ctx 覆盖全部执行中的 Run，进程关闭时取消，使 Run 以 interrupted 收敛而不是被直接杀掉。
	ctx  context.Context
	stop context.CancelFunc
	wg   sync.WaitGroup

	mu      sync.Mutex
	limit   int
	running int
	closed  bool
	queue   []int64
	slots   map[int64]*runSlot
}

// execute 驱动一次已持久化的 Run 走完完整生命周期；ctx 来自调度器而非 HTTP 请求。
func (e *runExecutor) execute(ctx context.Context, job runJob) {
	sessionID, runID, assistantID, input := job.sessionID, job.runID, job.assistantID, job.input
	runCtx := ctx
	var cancel context.CancelFunc
	if !input.Deadline.IsZero() {
		runCtx, cancel = context.WithDeadline(runCtx, input.Deadline.Add(runFinishGrace))
		defer cancel()
	}

	acc := runAccumulator{
		planMode:       input.PlanMode,
		planStepStates: make([]string, len(input.PlanSteps)),
		usage:          runUsage{ModelConfigID: input.Model.ModelConfigID},
	}
	var pending strings.Builder
	lastFlush := time.Now()
	assistantIDStr := strconv.FormatInt(assistantID, 10)

	// flushDelta 将内存中累积的文本增量刷入事件表并唤醒 SSE。
	flushDelta := func() error {
		if pending.Len() == 0 {
			return nil
		}
		chunk := pending.String()
		pending.Reset()
		lastFlush = time.Now()
		return e.appendEvent(runCtx, sessionID, runID, agent_domain.SSEEventMessageDelta, storedEventPayload{
			MessageID: assistantIDStr,
			Text:      chunk,
		})
	}

	runStartedAt := time.Now().UTC()
	acc.startedAt = runStartedAt
	err := e.repository.AgentRun.Start(runCtx, runID, runStartedAt)
	if err == nil {
		_ = e.appendEvent(runCtx, sessionID, runID, agent_domain.SSEEventRunStarted, storedEventPayload{
			MessageID: assistantIDStr,
		})
		err = e.runtime.ExecuteRun(runCtx, input, func(event agent_dto.RunEvent) error {
			if event.RunID != input.RunID {
				return agent_domain.ErrUnavailable
			}
			if err := acc.accept(event); err != nil {
				return err
			}
			switch event.Type {
			case agent_domain.RuntimeEventStarted:
				// Runtime 在注册取消句柄后才发 started；此前到达的停止请求在这里补发。
				e.forwardCancel(runID)
			case agent_domain.RuntimeEventPlanStep:
				return e.appendEvent(runCtx, sessionID, runID, agent_domain.SSEEventPlanStep, storedEventPayload{
					MessageID: assistantIDStr, PlanStep: event.PlanStep, StepStatus: event.StepStatus,
				})
			case agent_domain.RuntimeEventTextDelta:
				pending.WriteString(event.Text)
				if pending.Len() >= deltaFlushBytes || time.Since(lastFlush) >= deltaFlushDelay {
					return flushDelta()
				}
			case agent_domain.RuntimeEventToolPreparing, agent_domain.RuntimeEventToolStart:
				if err := flushDelta(); err != nil {
					return err
				}
				eventType := agent_domain.SSEEventToolStart
				if event.Type == agent_domain.RuntimeEventToolPreparing {
					eventType = agent_domain.SSEEventToolPreparing
				}
				return e.appendEvent(runCtx, sessionID, runID, eventType, storedEventPayload{
					MessageID:  assistantIDStr,
					ToolCallID: event.ToolCallID,
					ToolName:   event.ToolName,
					PlanStep:   acc.toolPlanStep(event.ToolCallID),
					ArgsJSON:   event.ToolArgs,
				})
			case agent_domain.RuntimeEventToolUpdate:
				if err := flushDelta(); err != nil {
					return err
				}
				return e.appendEvent(runCtx, sessionID, runID, agent_domain.SSEEventToolUpdate, storedEventPayload{
					MessageID:  assistantIDStr,
					ToolCallID: event.ToolCallID,
					ToolName:   event.ToolName,
					PlanStep:   acc.toolPlanStep(event.ToolCallID),
					Chunk:      event.ToolChunk,
				})
			case agent_domain.RuntimeEventToolEnd:
				if err := flushDelta(); err != nil {
					return err
				}
				return e.appendEvent(runCtx, sessionID, runID, agent_domain.SSEEventToolEnd, storedEventPayload{
					MessageID:  assistantIDStr,
					ToolCallID: event.ToolCallID,
					ToolName:   event.ToolName,
					PlanStep:   acc.toolPlanStep(event.ToolCallID),
					Output:     event.ToolOutput,
					IsError:    event.ToolIsError,
				})
			}
			return nil
		})
	}
	// 无论正常结束还是异常，先把残留的尾部文本刷出去。
	_ = flushDelta()

	if err != nil || acc.status == "" {
		acc.markInterrupted()
		if errors.Is(runCtx.Err(), context.DeadlineExceeded) {
			acc.status, acc.errorCode = agent_domain.RunStatusFailed, agent_domain.RunErrorCodeTimeout
		}
	}

	finishCtx, finishCancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer finishCancel()
	_ = e.finishRun(finishCtx, sessionID, runID, assistantID, acc)
}

// appendEvent 在短事务中写入一条公开事件并唤醒该会话的 SSE 订阅者。
func (e *runExecutor) appendEvent(
	ctx context.Context,
	sessionID, runID int64,
	eventType string,
	payload storedEventPayload,
) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	err = e.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
		_, err := tx.AgentRunEvent.Append(ctx, sessionID, runID, eventType, raw, time.Now().UTC())
		return err
	})
	if err == nil {
		e.hub.Notify(sessionID)
	}
	return err
}

// recoverStaleRun 检查并收敛进程异常退出后遗留的孤儿活动 Run，避免会话永久锁死；
// 仍在当前进程活跃执行的 Run 不受总时长限制，绝不误杀。
func (e *runExecutor) recoverStaleRun(ctx context.Context, sessionID int64) error {
	active, err := e.repository.AgentRun.GetActiveBySession(ctx, sessionID)
	if err != nil || active == nil {
		return err
	}
	if e.isRunning(active.ID) {
		return nil
	}
	if time.Since(active.CreatedAt) < orphanedRunGrace {
		return nil
	}
	return e.interruptOrphan(ctx, *active)
}

// interruptOrphan 回放已提交事件重建遗留 Run 的部分输出，并以 interrupted 原子写回终态。
func (e *runExecutor) interruptOrphan(ctx context.Context, active repository.AgentRun) error {
	sessionID := active.SessionID
	var request storedRunRequest
	if err := json.Unmarshal(active.Request, &request); err != nil {
		return err
	}
	assistant, err := e.repository.AgentMessage.AssistantByRun(ctx, active.ID)
	if err != nil {
		return err
	}
	var acc runAccumulator
	if err := e.repository.AgentSession.ReadSnapshot(ctx, func(tx *repository.Store) error {
		session, err := tx.AgentSession.Get(ctx, sessionID)
		if err != nil {
			return err
		}
		acc, _, err = replayRunOutput(ctx, tx, sessionID, active.ID, session.LastEventSeq, len(request.PlanSteps))
		return err
	}); err != nil {
		return err
	}
	acc.markInterrupted()
	err = e.finishRun(ctx, sessionID, active.ID, assistant.ID, acc)
	if errors.Is(err, agent_domain.ErrNotFound) {
		return nil
	}
	return err
}

// finishRun 在单次短事务中原子写回助手消息终态、Run 终态及终态公开事件，并唤醒 SSE。
func (e *runExecutor) finishRun(ctx context.Context, sessionID, runID, assistantID int64, acc runAccumulator) error {
	now := time.Now().UTC()
	durationMs := acc.durationMs(now)
	finalText := acc.finalText()
	content, err := mapping.AssistantContent(acc.finalParts(), durationMs)
	if err != nil {
		return err
	}
	planReady := false
	if acc.planMode && acc.status == agent_domain.RunStatusCompleted && acc.finishReason != "length" {
		text, err := mapping.AssistantFinalText(content)
		if err != nil {
			return err
		}
		planReady = strings.TrimSpace(text) != ""
	}
	result, err := acc.marshalResult(durationMs, planReady)
	if err != nil {
		return err
	}
	terminalEventType := terminalSSEEvent(acc.status)
	eventPayload, err := json.Marshal(storedEventPayload{
		MessageID:    strconv.FormatInt(assistantID, 10),
		Text:         finalText,
		FinishReason: acc.finishReason,
		ErrorCode:    acc.errorCode,
		DurationMs:   durationMs,
		PlanReady:    planReady,
		Usage:        acc.usage.response(),
	})
	if err != nil {
		return err
	}

	err = e.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
		if err := tx.AgentMessage.Finish(ctx, assistantID, acc.status, content, now); err != nil {
			return err
		}
		if err := tx.AgentRun.Finish(ctx, runID, acc.status, result, now); err != nil {
			return err
		}
		_, err := tx.AgentRunEvent.Append(ctx, sessionID, runID, terminalEventType, eventPayload, now)
		return err
	})
	if err == nil {
		e.hub.Notify(sessionID)
	}
	return err
}

// terminalSSEEvent 将 Run 终态映射为对外公开的 SSE 事件名。
func terminalSSEEvent(status string) string {
	switch status {
	case agent_domain.RunStatusCompleted:
		return agent_domain.SSEEventRunCompleted
	case agent_domain.RunStatusFailed:
		return agent_domain.SSEEventRunFailed
	case agent_domain.RunStatusCancelled:
		return agent_domain.SSEEventRunCancelled
	default:
		return agent_domain.SSEEventRunInterrupted
	}
}
