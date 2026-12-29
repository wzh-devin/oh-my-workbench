package agentruntime

import (
	"context"
	"io"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	runtime_v1 "github.com/devin/oh-my-workbench/api/internal/platform/agentruntime/gen"
)

// ExecuteRun 分开发送监控快照、应用目录与可执行工具，在同一双向流内处理控制帧。
func (c *Client) ExecuteRun(ctx context.Context, input agent_dto.RunInput, emit func(agent_dto.RunEvent) error) error {
	contextMessages := make([]*runtime_v1.ContextMessage, len(input.Context))
	for i, message := range input.Context {
		parts := make([]*runtime_v1.ContextPart, len(message.Parts))
		for j, part := range message.Parts {
			parts[j] = &runtime_v1.ContextPart{
				Type: part.Type, Text: part.Text, ToolName: part.ToolName, ArgsJson: part.ArgsJSON,
				Output: part.Output, IsError: part.IsError, ToolStatus: part.ToolStatus, AppId: part.AppID,
			}
		}
		contextMessages[i] = &runtime_v1.ContextMessage{
			MessageId: message.ID, Seq: message.Seq, Role: message.Role, Status: message.Status, Parts: parts,
		}
	}
	var workspace *runtime_v1.WorkspaceBinding
	if input.Workspace != nil {
		workspace = &runtime_v1.WorkspaceBinding{
			WorkspaceId:    input.Workspace.WorkspaceID,
			RootKey:        input.Workspace.RootKey,
			StorageBaseUrl: input.Workspace.StorageBaseURL,
			StorageToken:   input.Workspace.StorageToken,
			SandboxBaseUrl: input.Workspace.SandboxBaseURL,
			SandboxToken:   input.Workspace.SandboxToken,
		}
		if inventory := input.Workspace.Inventory; inventory != nil {
			workspace.SandboxInventory = &runtime_v1.AppTool{
				AppMode: inventory.AppMode, Description: inventory.Description, ParametersJson: inventory.Schema, ReadOnly: true,
			}
		}
	}
	open := c.runRPC.ExecuteRun
	if input.PlanMode {
		// 规划使用独立 RPC，旧 Runtime 会拒绝该调用，无法降级为具备写权限的普通 Run。
		open = c.runRPC.ExecutePlan
	}
	stream, err := open(ctx)
	if err != nil {
		return rpcError(err)
	}
	var deadlineUnixMs int64
	if !input.Deadline.IsZero() {
		deadlineUnixMs = input.Deadline.UnixMilli()
	}
	startReq := &runtime_v1.ExecuteRunRequest{
		AppStatusJson: input.AppStatusJSON,
		RunId:         input.RunID, SessionId: input.SessionID, UserMessageId: input.UserMessageID,
		AssistantMessageId: input.AssistantMessageID, Model: &runtime_v1.ModelSnapshot{
			Provider: provider(input.Model.Provider), ModelConfigId: input.Model.ModelConfigID,
			ModelId: input.Model.ModelID, ConfigRevision: input.Model.ConfigRevision,
			ConfigJson: input.Model.Config, Checks: input.Model.Checks,
		}, Context: contextMessages, PromptVersion: input.PromptVersion, DeadlineUnixMs: deadlineUnixMs,
		Workspace: workspace, ApprovalMode: input.ApprovalMode, PlanSteps: input.PlanSteps,
		Checkpoint: &runtime_v1.ContextCheckpoint{
			SummarySeq: input.Checkpoint.SummarySeq, Summary: input.Checkpoint.Summary, MaskSeq: input.Checkpoint.MaskSeq,
		},
		LastContextTokens: input.LastContextTokens, HistoryTruncated: input.HistoryTruncated,
	}
	if inspection := input.AppInspection; inspection != nil {
		startReq.AppInspection = &runtime_v1.AppTool{
			AppMode: inspection.AppMode, Description: inspection.Description, ParametersJson: inspection.Schema, ReadOnly: true,
		}
	}
	if creation := input.AppCreation; creation != nil {
		startReq.AppCreation = &runtime_v1.AppTool{AppMode: creation.AppMode, Description: creation.Description, ParametersJson: creation.Schema}
	}
	if publication := input.AppPublication; publication != nil {
		startReq.AppPublication = &runtime_v1.AppTool{AppMode: publication.AppMode, Description: publication.Description, ParametersJson: publication.Schema}
		startReq.AwaitAppPublication = input.AwaitAppPublication
	}
	if management := input.AppManagement; management != nil {
		startReq.AppManagement = &runtime_v1.AppTool{
			AppMode: management.AppMode, Description: management.Description, ParametersJson: management.Schema,
		}
	}
	for _, entry := range input.AppDirectory {
		startReq.AppDirectory = append(startReq.AppDirectory, &runtime_v1.AppDirectoryEntry{
			AppId: entry.AppID, Name: entry.Name, Operations: entry.Operations,
		})
	}
	for _, app := range input.Apps {
		manifest := &runtime_v1.AppManifest{AppId: app.AppID, Instructions: app.Instructions}
		for _, tool := range app.Tools {
			manifest.Tools = append(manifest.Tools, &runtime_v1.AppTool{
				Name: tool.Name, AppMode: tool.AppMode, Description: tool.Description, ParametersJson: tool.ParametersJSON,
				OnLoad: tool.OnLoad, Preload: tool.Preload, ReadOnly: tool.ReadOnly,
			})
		}
		startReq.Apps = append(startReq.Apps, manifest)
	}
	for _, skill := range input.Skills {
		startReq.Skills = append(startReq.Skills, &runtime_v1.SkillManifest{
			SkillId: skill.ID, Name: skill.Name, Description: skill.Description, Source: skill.Source, Version: skill.Version,
			Digest: skill.Digest, Dir: skill.Dir, Instructions: skill.Instructions, Files: skill.Files, ReadMode: skill.ReadMode,
			Referenced: skill.Referenced,
		})
	}
	for _, server := range input.MCPServers {
		manifest := &runtime_v1.McpServerManifest{ServerId: server.ID, Name: server.Name, Host: server.Host, Source: server.Source}
		for _, tool := range server.Tools {
			manifest.Tools = append(manifest.Tools, &runtime_v1.McpTool{
				Name: tool.Name, AppMode: tool.AppMode, Description: tool.Description, ParametersJson: tool.ParametersJSON, ReadOnly: tool.ReadOnly,
			})
		}
		startReq.McpServers = append(startReq.McpServers, manifest)
	}
	if err := stream.Send(&runtime_v1.RunClientMessage{
		Payload: &runtime_v1.RunClientMessage_Start{Start: startReq},
	}); err != nil {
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
		// 应用控制帧绑定本次流，模型数据不进入普通聊天事件。
		if req := raw.GetAppToolRequest(); req != nil {
			if raw.RunId != input.RunID || input.InvokeApp == nil || req.ToolCallId == "" || raw.RuntimeSeq != 0 {
				return agent_domain.ErrUnavailable
			}
			data, receipt, callErr := input.InvokeApp(ctx, req.ToolCallId, req.AppMode, req.ArgsJson)
			reply := &runtime_v1.AppToolResponse{ToolCallId: req.ToolCallId, ModelData: data, Receipt: receipt}
			if callErr != nil {
				reply.Error = callErr.Error()
			}
			if err := stream.Send(&runtime_v1.RunClientMessage{
				Payload: &runtime_v1.RunClientMessage_AppToolResponse{AppToolResponse: reply},
			}); err != nil {
				return rpcError(err)
			}
			continue
		}
		// 控制帧：Runtime 移动了会话压缩检查点，立即持久化，后续 Run 从新边界读取历史。
		if checkpoint := raw.GetCheckpoint(); checkpoint != nil {
			if raw.RunId != input.RunID || input.SaveCheckpoint == nil || raw.RuntimeSeq != 0 {
				return agent_domain.ErrUnavailable
			}
			if err := input.SaveCheckpoint(ctx, agent_dto.ContextCheckpoint{
				SummarySeq: checkpoint.GetSummarySeq(), Summary: checkpoint.GetSummary(), MaskSeq: checkpoint.GetMaskSeq(),
			}); err != nil {
				return err
			}
			continue
		}
		// 控制帧：Runtime 旁路上报执行追踪节点，不占用业务事件序号，写入失败不中断主链路。
		if span := raw.GetTraceSpan(); span != nil {
			if raw.RunId == input.RunID && raw.RuntimeSeq == 0 && input.RecordTraceSpan != nil {
				input.RecordTraceSpan(ctx, agent_dto.TraceSpanEvent{
					SpanID:           span.GetSpanId(),
					ParentSpanID:     span.GetParentSpanId(),
					Phase:            span.GetPhase(),
					TurnIndex:        int(span.GetTurnIndex()),
					Lane:             span.GetLane(),
					Kind:             span.GetKind(),
					Name:             span.GetName(),
					Status:           span.GetStatus(),
					StartedAtUnixMs:  span.GetStartedAtUnixMs(),
					EndedAtUnixMs:    span.GetEndedAtUnixMs(),
					TTFTMs:           span.GetTtftMs(),
					Summary:          span.GetSummary(),
					AttrsJSON:        span.GetAttrsJson(),
					PayloadJSON:      span.GetPayloadJson(),
					SystemPromptJSON: span.GetSystemPromptJson(),
					ToolSchemasJSON:  span.GetToolSchemasJson(),
				})
			}
			continue
		}
		// 控制帧：Node Runtime 执行命令工具时通过双向流按需申请沙箱租约，不占用有序业务事件序号。
		if leaseReq := raw.GetSandboxLeaseRequest(); leaseReq != nil {
			leaseResp := &runtime_v1.SandboxLeaseResponse{RequestId: leaseReq.GetRequestId()}
			if input.AcquireSandbox == nil {
				leaseResp.Error = "sandbox provider not configured"
			} else if baseURL, token, acqErr := input.AcquireSandbox(ctx, leaseReq.GetWorkspaceId(), leaseReq.GetRootKey()); acqErr != nil {
				leaseResp.Error = acqErr.Error()
			} else {
				leaseResp.BaseUrl, leaseResp.Token = baseURL, token
			}
			if sendErr := stream.Send(&runtime_v1.RunClientMessage{
				Payload: &runtime_v1.RunClientMessage_SandboxLease{SandboxLease: leaseResp},
			}); sendErr != nil {
				return rpcError(sendErr)
			}
			continue
		}
		// 控制帧：Node Runtime 执行高危工具前通过双向流请求人工审批，不占用有序业务事件序号。
		if approvalReq := raw.GetToolApprovalRequest(); approvalReq != nil {
			approvalResp := &runtime_v1.ToolApprovalDecision{
				ApprovalId: approvalReq.GetApprovalId(),
			}
			if input.RequestApproval == nil {
				approvalResp.Approved = false
				approvalResp.Reason = "approval handler not configured"
			} else if approved, reason, appErr := input.RequestApproval(
				ctx,
				approvalReq.GetApprovalId(),
				approvalReq.GetToolCallId(),
				approvalReq.GetToolName(),
				approvalReq.GetArgsJson(),
			); appErr != nil {
				approvalResp.Approved = false
				approvalResp.Reason = reason
				if approvalResp.Reason == "" {
					approvalResp.Reason = appErr.Error()
				}
			} else {
				approvalResp.Approved = approved
				approvalResp.Reason = reason
			}
			if sendErr := stream.Send(&runtime_v1.RunClientMessage{
				Payload: &runtime_v1.RunClientMessage_ToolApproval{ToolApproval: approvalResp},
			}); sendErr != nil {
				return rpcError(sendErr)
			}
			continue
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
			event.ContextWindow = value.Usage.GetContextWindow()
		case *runtime_v1.RuntimeEvent_Completed:
			event.Type, event.FinishReason = "completed", value.Completed.GetFinishReason()
		case *runtime_v1.RuntimeEvent_Failed:
			event.Type, event.Code, event.Message = "failed", value.Failed.GetCode(), value.Failed.GetMessage()
		case *runtime_v1.RuntimeEvent_Cancelled:
			event.Type = "cancelled"
		case *runtime_v1.RuntimeEvent_ToolStart:
			event.Type = agent_domain.RuntimeEventToolStart
			if value.ToolStart.GetPreparing() {
				event.Type = agent_domain.RuntimeEventToolPreparing
			}
			event.ToolCallID = value.ToolStart.GetToolCallId()
			event.ToolName = value.ToolStart.GetToolName()
			event.ToolArgs = value.ToolStart.GetArgsJson()
		case *runtime_v1.RuntimeEvent_ToolUpdate:
			event.Type = agent_domain.RuntimeEventToolUpdate
			event.ToolCallID = value.ToolUpdate.GetToolCallId()
			event.ToolName = value.ToolUpdate.GetToolName()
			event.ToolChunk = value.ToolUpdate.GetChunk()
		case *runtime_v1.RuntimeEvent_ToolEnd:
			event.Type = agent_domain.RuntimeEventToolEnd
			event.ToolCallID = value.ToolEnd.GetToolCallId()
			event.ToolName = value.ToolEnd.GetToolName()
			event.ToolOutput = value.ToolEnd.GetOutput()
			event.ToolIsError = value.ToolEnd.GetIsError()
		case *runtime_v1.RuntimeEvent_PlanStepUpdate:
			event.Type = agent_domain.RuntimeEventPlanStep
			event.PlanStep = int(value.PlanStepUpdate.GetStep())
			event.StepStatus = value.PlanStepUpdate.GetStatus()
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
