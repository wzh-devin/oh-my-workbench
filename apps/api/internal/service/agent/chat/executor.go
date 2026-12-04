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
}

// runExecutor 负责单次 Run 的后台执行、流式事件落盘、唤醒 SSE 订阅者与终态收敛。
type runExecutor struct {
	repository *repository.Store
	runtime    agent_dto.RunRuntime
	hub        *eventHub
	approvals  *approvalHub
	mu         sync.Mutex
	activeRuns map[int64]struct{}
}

// track 登记当前进程正在执行的 Run，避免长任务被僵尸回收逻辑误杀。
func (e *runExecutor) track(runID int64) {
	e.mu.Lock()
	if e.activeRuns == nil {
		e.activeRuns = make(map[int64]struct{})
	}
	e.activeRuns[runID] = struct{}{}
	e.mu.Unlock()
}

// untrack 在 Run 执行结束时移除内存活跃登记。
func (e *runExecutor) untrack(runID int64) {
	e.mu.Lock()
	delete(e.activeRuns, runID)
	e.mu.Unlock()
}

// isRunning 判断指定 Run 是否仍在当前进程中活跃执行。
func (e *runExecutor) isRunning(runID int64) bool {
	e.mu.Lock()
	_, ok := e.activeRuns[runID]
	e.mu.Unlock()
	return ok
}

// execute 后台驱动一次已持久化的 Run 走完完整生命周期，脱离客户端 HTTP 取消影响。
func (e *runExecutor) execute(ctx context.Context, sessionID, runID, assistantID int64, input agent_dto.RunInput) {
	e.track(runID)
	defer e.untrack(runID)

	runCtx := context.WithoutCancel(ctx)
	var cancel context.CancelFunc
	if !input.Deadline.IsZero() {
		runCtx, cancel = context.WithDeadline(runCtx, input.Deadline.Add(runFinishGrace))
		defer cancel()
	}

	acc := runAccumulator{planMode: input.PlanMode, planStepStates: make([]string, len(input.PlanSteps))}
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
