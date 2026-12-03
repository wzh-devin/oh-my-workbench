package chat

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
)

const (
	chatRunTimeout  = 90 * time.Second
	staleRunAfter   = 2 * time.Minute
	deltaFlushDelay = 50 * time.Millisecond
	deltaFlushBytes = 128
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
}

// runExecutor 负责单次 Run 的后台执行、流式事件落盘、唤醒 SSE 订阅者与终态收敛。
type runExecutor struct {
	repository *repository.Store
	runtime    agent_dto.RunRuntime
	hub        *eventHub
	approvals  *approvalHub
}

// execute 后台驱动一次已持久化的 Run 走完完整生命周期，脱离客户端 HTTP 取消影响。
func (e *runExecutor) execute(ctx context.Context, sessionID, runID, assistantID int64, input agent_dto.RunInput) {
	runCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), chatRunTimeout+10*time.Second)
	defer cancel()

	var acc runAccumulator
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
			case agent_domain.RuntimeEventTextDelta:
				pending.WriteString(event.Text)
				if pending.Len() >= deltaFlushBytes || time.Since(lastFlush) >= deltaFlushDelay {
					return flushDelta()
				}
			case agent_domain.RuntimeEventToolStart:
				if err := flushDelta(); err != nil {
					return err
				}
				return e.appendEvent(runCtx, sessionID, runID, agent_domain.SSEEventToolStart, storedEventPayload{
					MessageID:  assistantIDStr,
					ToolCallID: event.ToolCallID,
					ToolName:   event.ToolName,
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

// recoverStaleRun 检查并收敛超过执行时限的遗留活动 Run，避免会话永久锁死。
func (e *runExecutor) recoverStaleRun(ctx context.Context, sessionID int64) error {
	active, err := e.repository.AgentRun.GetActiveBySession(ctx, sessionID)
	if err != nil || active == nil || time.Since(active.CreatedAt) < staleRunAfter {
		return err
	}
	assistant, err := e.repository.AgentMessage.AssistantByRun(ctx, active.ID)
	if err != nil {
		return err
	}
	var acc runAccumulator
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
	result, err := acc.marshalResult(durationMs)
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
