package agentruntime

import (
	"context"
	"io"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	runtime_v1 "github.com/devin/oh-my-workbench/api/internal/platform/agentruntime/gen"
)

func (c *Client) ExecuteRun(ctx context.Context, input agent_dto.RunInput, emit func(agent_dto.RunEvent) error) error {
	contextMessages := make([]*runtime_v1.ContextMessage, len(input.Context))
	for i, message := range input.Context {
		parts := make([]*runtime_v1.ContextPart, len(message.Parts))
		for j, part := range message.Parts {
			parts[j] = &runtime_v1.ContextPart{Type: part.Type, Text: part.Text}
		}
		contextMessages[i] = &runtime_v1.ContextMessage{MessageId: message.ID, Role: message.Role, Parts: parts}
	}
	stream, err := c.runRPC.ExecuteRun(ctx, &runtime_v1.ExecuteRunRequest{
		RunId: input.RunID, SessionId: input.SessionID, UserMessageId: input.UserMessageID,
		AssistantMessageId: input.AssistantMessageID, Model: &runtime_v1.ModelSnapshot{
			Provider: provider(input.Model.Provider), ModelConfigId: input.Model.ModelConfigID,
			ModelId: input.Model.ModelID, ConfigRevision: input.Model.ConfigRevision,
			ConfigJson: input.Model.Config, Checks: input.Model.Checks,
		}, Context: contextMessages, PromptVersion: input.PromptVersion, DeadlineUnixMs: input.Deadline.UnixMilli(),
	})
	if err != nil {
		return rpcError(err)
	}
	for {
		raw, err := stream.Recv()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return rpcError(err)
		}
		if raw.GetSchemaVersion() != 1 || raw.GetRunId() != input.RunID || raw.GetRuntimeSeq() <= 0 {
			return agent_domain.ErrUnavailable
		}
		event := agent_dto.RunEvent{RunID: raw.GetRunId(), Seq: raw.GetRuntimeSeq()}
		switch value := raw.GetPayload().(type) {
		case *runtime_v1.RuntimeEvent_Started:
			event.Type = "started"
		case *runtime_v1.RuntimeEvent_TextDelta:
			event.Type, event.PartIndex, event.Text = "text_delta", value.TextDelta.GetPartIndex(), value.TextDelta.GetText()
		case *runtime_v1.RuntimeEvent_MessageEnd:
			event.Type = "message_end"
		case *runtime_v1.RuntimeEvent_Usage:
			event.Type = "usage"
			event.InputTokens, event.OutputTokens = value.Usage.GetInputTokens(), value.Usage.GetOutputTokens()
			event.CacheRead, event.CacheWrite = value.Usage.GetCacheReadTokens(), value.Usage.GetCacheWriteTokens()
		case *runtime_v1.RuntimeEvent_Completed:
			event.Type, event.FinishReason = "completed", value.Completed.GetFinishReason()
		case *runtime_v1.RuntimeEvent_Failed:
			event.Type, event.Code, event.Message = "failed", value.Failed.GetCode(), value.Failed.GetMessage()
		case *runtime_v1.RuntimeEvent_Cancelled:
			event.Type = "cancelled"
		default:
			return agent_domain.ErrUnavailable
		}
		if err := emit(event); err != nil {
			return err
		}
	}
}

func (c *Client) CancelRun(ctx context.Context, runID string) (bool, error) {
	result, err := c.runRPC.CancelRun(ctx, &runtime_v1.CancelRunRequest{RunId: runID})
	if err != nil {
		return false, rpcError(err)
	}
	return result.GetAccepted(), nil
}
