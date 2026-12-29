import type * as grpc from '@grpc/grpc-js';
import type { MessageTypeDefinition } from '@grpc/proto-loader';

import type { AppDirectoryEntry as _workbench_agent_v1_AppDirectoryEntry, AppDirectoryEntry__Output as _workbench_agent_v1_AppDirectoryEntry__Output } from './workbench/agent/v1/AppDirectoryEntry.ts';
import type { AppManifest as _workbench_agent_v1_AppManifest, AppManifest__Output as _workbench_agent_v1_AppManifest__Output } from './workbench/agent/v1/AppManifest.ts';
import type { AppTool as _workbench_agent_v1_AppTool, AppTool__Output as _workbench_agent_v1_AppTool__Output } from './workbench/agent/v1/AppTool.ts';
import type { AppToolRequest as _workbench_agent_v1_AppToolRequest, AppToolRequest__Output as _workbench_agent_v1_AppToolRequest__Output } from './workbench/agent/v1/AppToolRequest.ts';
import type { AppToolResponse as _workbench_agent_v1_AppToolResponse, AppToolResponse__Output as _workbench_agent_v1_AppToolResponse__Output } from './workbench/agent/v1/AppToolResponse.ts';
import type { CancelRunRequest as _workbench_agent_v1_CancelRunRequest, CancelRunRequest__Output as _workbench_agent_v1_CancelRunRequest__Output } from './workbench/agent/v1/CancelRunRequest.ts';
import type { CancelRunResponse as _workbench_agent_v1_CancelRunResponse, CancelRunResponse__Output as _workbench_agent_v1_CancelRunResponse__Output } from './workbench/agent/v1/CancelRunResponse.ts';
import type { CatalogModel as _workbench_agent_v1_CatalogModel, CatalogModel__Output as _workbench_agent_v1_CatalogModel__Output } from './workbench/agent/v1/CatalogModel.ts';
import type { CatalogResponse as _workbench_agent_v1_CatalogResponse, CatalogResponse__Output as _workbench_agent_v1_CatalogResponse__Output } from './workbench/agent/v1/CatalogResponse.ts';
import type { ContextCheckpoint as _workbench_agent_v1_ContextCheckpoint, ContextCheckpoint__Output as _workbench_agent_v1_ContextCheckpoint__Output } from './workbench/agent/v1/ContextCheckpoint.ts';
import type { ContextMessage as _workbench_agent_v1_ContextMessage, ContextMessage__Output as _workbench_agent_v1_ContextMessage__Output } from './workbench/agent/v1/ContextMessage.ts';
import type { ContextPart as _workbench_agent_v1_ContextPart, ContextPart__Output as _workbench_agent_v1_ContextPart__Output } from './workbench/agent/v1/ContextPart.ts';
import type { ExecuteRunRequest as _workbench_agent_v1_ExecuteRunRequest, ExecuteRunRequest__Output as _workbench_agent_v1_ExecuteRunRequest__Output } from './workbench/agent/v1/ExecuteRunRequest.ts';
import type { HealthRequest as _workbench_agent_v1_HealthRequest, HealthRequest__Output as _workbench_agent_v1_HealthRequest__Output } from './workbench/agent/v1/HealthRequest.ts';
import type { HealthResponse as _workbench_agent_v1_HealthResponse, HealthResponse__Output as _workbench_agent_v1_HealthResponse__Output } from './workbench/agent/v1/HealthResponse.ts';
import type { McpServerManifest as _workbench_agent_v1_McpServerManifest, McpServerManifest__Output as _workbench_agent_v1_McpServerManifest__Output } from './workbench/agent/v1/McpServerManifest.ts';
import type { McpTool as _workbench_agent_v1_McpTool, McpTool__Output as _workbench_agent_v1_McpTool__Output } from './workbench/agent/v1/McpTool.ts';
import type { ModelRuntimeClient as _workbench_agent_v1_ModelRuntimeClient, ModelRuntimeDefinition as _workbench_agent_v1_ModelRuntimeDefinition } from './workbench/agent/v1/ModelRuntime.ts';
import type { ModelSnapshot as _workbench_agent_v1_ModelSnapshot, ModelSnapshot__Output as _workbench_agent_v1_ModelSnapshot__Output } from './workbench/agent/v1/ModelSnapshot.ts';
import type { ProviderSnapshot as _workbench_agent_v1_ProviderSnapshot, ProviderSnapshot__Output as _workbench_agent_v1_ProviderSnapshot__Output } from './workbench/agent/v1/ProviderSnapshot.ts';
import type { RunCancelled as _workbench_agent_v1_RunCancelled, RunCancelled__Output as _workbench_agent_v1_RunCancelled__Output } from './workbench/agent/v1/RunCancelled.ts';
import type { RunClientMessage as _workbench_agent_v1_RunClientMessage, RunClientMessage__Output as _workbench_agent_v1_RunClientMessage__Output } from './workbench/agent/v1/RunClientMessage.ts';
import type { RunCompleted as _workbench_agent_v1_RunCompleted, RunCompleted__Output as _workbench_agent_v1_RunCompleted__Output } from './workbench/agent/v1/RunCompleted.ts';
import type { RunFailed as _workbench_agent_v1_RunFailed, RunFailed__Output as _workbench_agent_v1_RunFailed__Output } from './workbench/agent/v1/RunFailed.ts';
import type { RunMessageEnd as _workbench_agent_v1_RunMessageEnd, RunMessageEnd__Output as _workbench_agent_v1_RunMessageEnd__Output } from './workbench/agent/v1/RunMessageEnd.ts';
import type { RunPlanStepUpdate as _workbench_agent_v1_RunPlanStepUpdate, RunPlanStepUpdate__Output as _workbench_agent_v1_RunPlanStepUpdate__Output } from './workbench/agent/v1/RunPlanStepUpdate.ts';
import type { RunRuntimeClient as _workbench_agent_v1_RunRuntimeClient, RunRuntimeDefinition as _workbench_agent_v1_RunRuntimeDefinition } from './workbench/agent/v1/RunRuntime.ts';
import type { RunStarted as _workbench_agent_v1_RunStarted, RunStarted__Output as _workbench_agent_v1_RunStarted__Output } from './workbench/agent/v1/RunStarted.ts';
import type { RunTextDelta as _workbench_agent_v1_RunTextDelta, RunTextDelta__Output as _workbench_agent_v1_RunTextDelta__Output } from './workbench/agent/v1/RunTextDelta.ts';
import type { RunToolEnd as _workbench_agent_v1_RunToolEnd, RunToolEnd__Output as _workbench_agent_v1_RunToolEnd__Output } from './workbench/agent/v1/RunToolEnd.ts';
import type { RunToolStart as _workbench_agent_v1_RunToolStart, RunToolStart__Output as _workbench_agent_v1_RunToolStart__Output } from './workbench/agent/v1/RunToolStart.ts';
import type { RunToolUpdate as _workbench_agent_v1_RunToolUpdate, RunToolUpdate__Output as _workbench_agent_v1_RunToolUpdate__Output } from './workbench/agent/v1/RunToolUpdate.ts';
import type { RunUsage as _workbench_agent_v1_RunUsage, RunUsage__Output as _workbench_agent_v1_RunUsage__Output } from './workbench/agent/v1/RunUsage.ts';
import type { RuntimeEvent as _workbench_agent_v1_RuntimeEvent, RuntimeEvent__Output as _workbench_agent_v1_RuntimeEvent__Output } from './workbench/agent/v1/RuntimeEvent.ts';
import type { SandboxLeaseRequest as _workbench_agent_v1_SandboxLeaseRequest, SandboxLeaseRequest__Output as _workbench_agent_v1_SandboxLeaseRequest__Output } from './workbench/agent/v1/SandboxLeaseRequest.ts';
import type { SandboxLeaseResponse as _workbench_agent_v1_SandboxLeaseResponse, SandboxLeaseResponse__Output as _workbench_agent_v1_SandboxLeaseResponse__Output } from './workbench/agent/v1/SandboxLeaseResponse.ts';
import type { SkillManifest as _workbench_agent_v1_SkillManifest, SkillManifest__Output as _workbench_agent_v1_SkillManifest__Output } from './workbench/agent/v1/SkillManifest.ts';
import type { TestCheck as _workbench_agent_v1_TestCheck, TestCheck__Output as _workbench_agent_v1_TestCheck__Output } from './workbench/agent/v1/TestCheck.ts';
import type { TestResponse as _workbench_agent_v1_TestResponse, TestResponse__Output as _workbench_agent_v1_TestResponse__Output } from './workbench/agent/v1/TestResponse.ts';
import type { ToolApprovalDecision as _workbench_agent_v1_ToolApprovalDecision, ToolApprovalDecision__Output as _workbench_agent_v1_ToolApprovalDecision__Output } from './workbench/agent/v1/ToolApprovalDecision.ts';
import type { ToolApprovalRequest as _workbench_agent_v1_ToolApprovalRequest, ToolApprovalRequest__Output as _workbench_agent_v1_ToolApprovalRequest__Output } from './workbench/agent/v1/ToolApprovalRequest.ts';
import type { TraceSpanEvent as _workbench_agent_v1_TraceSpanEvent, TraceSpanEvent__Output as _workbench_agent_v1_TraceSpanEvent__Output } from './workbench/agent/v1/TraceSpanEvent.ts';
import type { WorkspaceBinding as _workbench_agent_v1_WorkspaceBinding, WorkspaceBinding__Output as _workbench_agent_v1_WorkspaceBinding__Output } from './workbench/agent/v1/WorkspaceBinding.ts';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  workbench: {
    agent: {
      v1: {
        AppDirectoryEntry: MessageTypeDefinition<_workbench_agent_v1_AppDirectoryEntry, _workbench_agent_v1_AppDirectoryEntry__Output>
        AppManifest: MessageTypeDefinition<_workbench_agent_v1_AppManifest, _workbench_agent_v1_AppManifest__Output>
        AppTool: MessageTypeDefinition<_workbench_agent_v1_AppTool, _workbench_agent_v1_AppTool__Output>
        AppToolRequest: MessageTypeDefinition<_workbench_agent_v1_AppToolRequest, _workbench_agent_v1_AppToolRequest__Output>
        AppToolResponse: MessageTypeDefinition<_workbench_agent_v1_AppToolResponse, _workbench_agent_v1_AppToolResponse__Output>
        CancelRunRequest: MessageTypeDefinition<_workbench_agent_v1_CancelRunRequest, _workbench_agent_v1_CancelRunRequest__Output>
        CancelRunResponse: MessageTypeDefinition<_workbench_agent_v1_CancelRunResponse, _workbench_agent_v1_CancelRunResponse__Output>
        CatalogModel: MessageTypeDefinition<_workbench_agent_v1_CatalogModel, _workbench_agent_v1_CatalogModel__Output>
        CatalogResponse: MessageTypeDefinition<_workbench_agent_v1_CatalogResponse, _workbench_agent_v1_CatalogResponse__Output>
        ContextCheckpoint: MessageTypeDefinition<_workbench_agent_v1_ContextCheckpoint, _workbench_agent_v1_ContextCheckpoint__Output>
        ContextMessage: MessageTypeDefinition<_workbench_agent_v1_ContextMessage, _workbench_agent_v1_ContextMessage__Output>
        ContextPart: MessageTypeDefinition<_workbench_agent_v1_ContextPart, _workbench_agent_v1_ContextPart__Output>
        ExecuteRunRequest: MessageTypeDefinition<_workbench_agent_v1_ExecuteRunRequest, _workbench_agent_v1_ExecuteRunRequest__Output>
        HealthRequest: MessageTypeDefinition<_workbench_agent_v1_HealthRequest, _workbench_agent_v1_HealthRequest__Output>
        HealthResponse: MessageTypeDefinition<_workbench_agent_v1_HealthResponse, _workbench_agent_v1_HealthResponse__Output>
        McpServerManifest: MessageTypeDefinition<_workbench_agent_v1_McpServerManifest, _workbench_agent_v1_McpServerManifest__Output>
        McpTool: MessageTypeDefinition<_workbench_agent_v1_McpTool, _workbench_agent_v1_McpTool__Output>
        ModelRuntime: SubtypeConstructor<typeof grpc.Client, _workbench_agent_v1_ModelRuntimeClient> & { service: _workbench_agent_v1_ModelRuntimeDefinition }
        ModelSnapshot: MessageTypeDefinition<_workbench_agent_v1_ModelSnapshot, _workbench_agent_v1_ModelSnapshot__Output>
        ProviderSnapshot: MessageTypeDefinition<_workbench_agent_v1_ProviderSnapshot, _workbench_agent_v1_ProviderSnapshot__Output>
        RunCancelled: MessageTypeDefinition<_workbench_agent_v1_RunCancelled, _workbench_agent_v1_RunCancelled__Output>
        RunClientMessage: MessageTypeDefinition<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RunClientMessage__Output>
        RunCompleted: MessageTypeDefinition<_workbench_agent_v1_RunCompleted, _workbench_agent_v1_RunCompleted__Output>
        RunFailed: MessageTypeDefinition<_workbench_agent_v1_RunFailed, _workbench_agent_v1_RunFailed__Output>
        RunMessageEnd: MessageTypeDefinition<_workbench_agent_v1_RunMessageEnd, _workbench_agent_v1_RunMessageEnd__Output>
        RunPlanStepUpdate: MessageTypeDefinition<_workbench_agent_v1_RunPlanStepUpdate, _workbench_agent_v1_RunPlanStepUpdate__Output>
        RunRuntime: SubtypeConstructor<typeof grpc.Client, _workbench_agent_v1_RunRuntimeClient> & { service: _workbench_agent_v1_RunRuntimeDefinition }
        RunStarted: MessageTypeDefinition<_workbench_agent_v1_RunStarted, _workbench_agent_v1_RunStarted__Output>
        RunTextDelta: MessageTypeDefinition<_workbench_agent_v1_RunTextDelta, _workbench_agent_v1_RunTextDelta__Output>
        RunToolEnd: MessageTypeDefinition<_workbench_agent_v1_RunToolEnd, _workbench_agent_v1_RunToolEnd__Output>
        RunToolStart: MessageTypeDefinition<_workbench_agent_v1_RunToolStart, _workbench_agent_v1_RunToolStart__Output>
        RunToolUpdate: MessageTypeDefinition<_workbench_agent_v1_RunToolUpdate, _workbench_agent_v1_RunToolUpdate__Output>
        RunUsage: MessageTypeDefinition<_workbench_agent_v1_RunUsage, _workbench_agent_v1_RunUsage__Output>
        RuntimeEvent: MessageTypeDefinition<_workbench_agent_v1_RuntimeEvent, _workbench_agent_v1_RuntimeEvent__Output>
        SandboxLeaseRequest: MessageTypeDefinition<_workbench_agent_v1_SandboxLeaseRequest, _workbench_agent_v1_SandboxLeaseRequest__Output>
        SandboxLeaseResponse: MessageTypeDefinition<_workbench_agent_v1_SandboxLeaseResponse, _workbench_agent_v1_SandboxLeaseResponse__Output>
        SkillManifest: MessageTypeDefinition<_workbench_agent_v1_SkillManifest, _workbench_agent_v1_SkillManifest__Output>
        TestCheck: MessageTypeDefinition<_workbench_agent_v1_TestCheck, _workbench_agent_v1_TestCheck__Output>
        TestResponse: MessageTypeDefinition<_workbench_agent_v1_TestResponse, _workbench_agent_v1_TestResponse__Output>
        ToolApprovalDecision: MessageTypeDefinition<_workbench_agent_v1_ToolApprovalDecision, _workbench_agent_v1_ToolApprovalDecision__Output>
        ToolApprovalRequest: MessageTypeDefinition<_workbench_agent_v1_ToolApprovalRequest, _workbench_agent_v1_ToolApprovalRequest__Output>
        TraceSpanEvent: MessageTypeDefinition<_workbench_agent_v1_TraceSpanEvent, _workbench_agent_v1_TraceSpanEvent__Output>
        WorkspaceBinding: MessageTypeDefinition<_workbench_agent_v1_WorkspaceBinding, _workbench_agent_v1_WorkspaceBinding__Output>
      }
    }
  }
}
