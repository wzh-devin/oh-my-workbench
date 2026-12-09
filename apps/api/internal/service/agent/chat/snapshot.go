package chat

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	common_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/common"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
)

// readSessionSnapshot 读取同一数据库视图中的消息和 Run，补齐最新页里的流式助手消息。
func readSessionSnapshot(ctx context.Context, tx *repository.Store, input agent_req.SessionDetailRequest) (agent_resp.SessionDetailResponse, error) {
	record, err := tx.AgentSession.Get(ctx, input.ID)
	if errors.Is(err, agent_domain.ErrNotFound) {
		return agent_resp.SessionDetailResponse{}, agent_domain.ErrSessionNotFound
	}
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	items, next, err := tx.AgentMessage.ListPage(ctx, input.ID, input.Limit, input.Cursor)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	slices.Reverse(items)
	messages, err := mapping.Messages(items)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	if err := hydrateRunMetadata(ctx, tx, input.ID, messages); err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	active, err := tx.AgentRun.GetActiveBySession(ctx, input.ID)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	detail := agent_resp.SessionDetailResponse{
		Session:     mapping.Session(record),
		Messages:    common_resp.CursorPageResponse[agent_resp.MessageResponse]{Items: messages, NextCursor: next},
		ActiveRun:   mapping.ActiveRun(active),
		SnapshotSeq: record.LastMessageSeq,
		EventSeq:    record.LastEventSeq,
	}
	if input.Cursor != "" {
		return detail, nil
	}
	totals, err := tx.AgentRun.UsageTotals(ctx, input.ID)
	if err != nil {
		return detail, err
	}
	if totals.InputTokens+totals.OutputTokens+totals.CacheReadTokens+totals.CacheWriteTokens > 0 {
		value := agent_resp.SessionUsageResponse(totals)
		detail.Usage = &value
	}
	if active == nil {
		if n := len(messages); n > 0 && messages[n-1].IsPlan {
			latest := messages[n-1]
			detail.PendingPlanRunID = &latest.RunID
		}
		return detail, nil
	}
	var request storedRunRequest
	if err := json.Unmarshal(active.Request, &request); err != nil {
		return detail, err
	}
	detail.ActiveRun.PlanMode = request.PlanMode
	for i := range messages {
		message := &messages[i]
		if message.RunID == active.ID && message.Role == agent_domain.MessageRoleAssistant {
			err := restoreActiveOutput(ctx, tx, record.ID, detail.EventSeq, detail.ActiveRun, message)
			return detail, err
		}
	}
	return detail, nil
}

// hydrateRunMetadata 为新旧消息分页补充计划步骤和明确的运行结果。
func hydrateRunMetadata(ctx context.Context, tx *repository.Store, sessionID int64, messages []agent_resp.MessageResponse) error {
	assistants := make(map[int64]*agent_resp.MessageResponse)
	for i := range messages {
		if messages[i].Role == agent_domain.MessageRoleAssistant {
			assistants[messages[i].RunID] = &messages[i]
		}
	}
	if len(assistants) == 0 {
		return nil
	}
	runIDs := make([]int64, 0, len(assistants))
	for id := range assistants {
		runIDs = append(runIDs, id)
	}
	runs, err := tx.AgentRun.ForMessages(ctx, sessionID, runIDs)
	if err != nil {
		return err
	}
	legacy := make(map[int64][]*agent_resp.MessageResponse)
	for _, run := range runs {
		var request storedRunRequest
		var result storedRunResult
		if err := json.Unmarshal(run.Request, &request); err != nil {
			return err
		}
		if err := json.Unmarshal(run.Result, &result); err != nil {
			return err
		}
		message := assistants[run.ID]
		message.IsPlan = run.Status == agent_domain.RunStatusCompleted && result.PlanReady
		message.ErrorCode = result.ErrorCode
		// 早期 Run 的 result.usage 未记录模型，按请求快照补齐。
		if result.Usage.ModelConfigID == "" {
			result.Usage.ModelConfigID = request.ModelConfigID
		}
		message.Usage = result.Usage.response()
		for i, title := range request.PlanSteps {
			status := "pending"
			if i < len(result.PlanStepStates) && validPlanStepStatus(result.PlanStepStates[i]) {
				status = result.PlanStepStates[i]
			}
			message.PlanSteps = append(message.PlanSteps, agent_resp.PlanStepResponse{Title: title, Status: status})
		}
		if request.PlanRunID != nil && !request.PlanMode && !request.DiscardPlan && len(request.PlanSteps) == 0 {
			legacy[*request.PlanRunID] = append(legacy[*request.PlanRunID], message)
		}
	}
	if len(legacy) == 0 {
		return nil
	}
	planIDs := make([]int64, 0, len(legacy))
	for id := range legacy {
		planIDs = append(planIDs, id)
	}
	sources, err := tx.AgentMessage.AssistantsByRuns(ctx, sessionID, planIDs)
	if err != nil {
		return err
	}
	for _, source := range sources {
		text, err := mapping.AssistantFinalText(source.Content)
		if err != nil {
			return err
		}
		titles := planStepsFromMarkdown(text)
		steps := make([]agent_resp.PlanStepResponse, 0, len(titles))
		for _, title := range titles {
			steps = append(steps, agent_resp.PlanStepResponse{Title: title, Status: "unreported"})
		}
		for _, message := range legacy[source.RunID] {
			message.PlanSteps = steps
		}
	}
	return nil
}

// restoreActiveOutput 将快照水位内的已提交输出和审批投影到活动消息。
func restoreActiveOutput(
	ctx context.Context,
	tx *repository.Store,
	sessionID, throughSeq int64,
	active *agent_resp.ActiveRunResponse,
	message *agent_resp.MessageResponse,
) error {
	output, approval, err := replayRunOutput(ctx, tx, sessionID, active.ID, throughSeq, len(message.PlanSteps))
	if err != nil {
		return err
	}
	active.PendingApproval = approval
	for i, status := range output.planStepStates {
		if status != "" {
			message.PlanSteps[i].Status = status
		}
	}
	parts, err := mapping.ProjectMessageParts(output.parts)
	if err != nil {
		return err
	}
	if len(parts) > 0 {
		message.Status = agent_domain.MessageStatusStreaming
		message.Parts = parts
	}
	return nil
}

// replayRunOutput 为活动快照和遗留 Run 收尾复用已提交事件的顺序与片段归并。
func replayRunOutput(
	ctx context.Context,
	tx *repository.Store,
	sessionID, runID, throughSeq int64,
	stepCount int,
) (runAccumulator, *agent_resp.PendingApprovalResponse, error) {
	const batchSize = 100
	output := runAccumulator{planStepStates: make([]string, stepCount)}
	var approval *agent_resp.PendingApprovalResponse
	for afterSeq := int64(0); afterSeq < throughSeq; {
		events, err := tx.AgentRunEvent.ListRunThrough(ctx, sessionID, runID, afterSeq, throughSeq, batchSize)
		if err != nil {
			return output, nil, err
		}
		for _, event := range events {
			var data storedEventPayload
			if err := json.Unmarshal(event.Payload, &data); err != nil {
				return output, nil, err
			}
			switch event.Type {
			case agent_domain.SSEEventRunStarted:
				output.startedAt = event.CreatedAt
			case agent_domain.SSEEventPlanStep:
				if data.PlanStep > 0 && data.PlanStep <= stepCount && validPlanStepStatus(data.StepStatus) {
					output.planStepStates[data.PlanStep-1] = data.StepStatus
				}
			case agent_domain.SSEEventMessageDelta:
				output.appendTextDelta(data.Text)
			case agent_domain.SSEEventToolPreparing:
				output.prepareTool(data.ToolCallID, data.ToolName)
			case agent_domain.SSEEventToolStart:
				output.upsertToolStart(data.ToolCallID, data.ToolName, data.ArgsJSON)
			case agent_domain.SSEEventToolUpdate:
				output.appendToolChunk(data.ToolCallID, data.ToolName, data.Chunk)
			case agent_domain.SSEEventToolEnd:
				output.finishToolCall(data.ToolCallID, data.ToolName, data.Output, data.IsError)
				if approval != nil && approval.ToolCallID == data.ToolCallID {
					approval = nil
				}
			case agent_domain.SSEEventToolApprovalRequired:
				approval = &agent_resp.PendingApprovalResponse{
					ID: data.ApprovalID, ToolCallID: data.ToolCallID, ToolName: data.ToolName, ArgsJSON: data.ArgsJSON,
				}
			case agent_domain.SSEEventToolApprovalResolved:
				if approval != nil && approval.ID == data.ApprovalID {
					approval = nil
				}
			}
		}
		if len(events) < batchSize {
			break
		}
		afterSeq = events[len(events)-1].Seq
	}
	return output, approval, nil
}
