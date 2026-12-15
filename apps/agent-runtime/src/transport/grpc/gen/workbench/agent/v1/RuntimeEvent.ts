// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { RunStarted as _workbench_agent_v1_RunStarted, RunStarted__Output as _workbench_agent_v1_RunStarted__Output } from '../../../workbench/agent/v1/RunStarted.ts';
import type { RunTextDelta as _workbench_agent_v1_RunTextDelta, RunTextDelta__Output as _workbench_agent_v1_RunTextDelta__Output } from '../../../workbench/agent/v1/RunTextDelta.ts';
import type { RunMessageEnd as _workbench_agent_v1_RunMessageEnd, RunMessageEnd__Output as _workbench_agent_v1_RunMessageEnd__Output } from '../../../workbench/agent/v1/RunMessageEnd.ts';
import type { RunUsage as _workbench_agent_v1_RunUsage, RunUsage__Output as _workbench_agent_v1_RunUsage__Output } from '../../../workbench/agent/v1/RunUsage.ts';
import type { RunCompleted as _workbench_agent_v1_RunCompleted, RunCompleted__Output as _workbench_agent_v1_RunCompleted__Output } from '../../../workbench/agent/v1/RunCompleted.ts';
import type { RunFailed as _workbench_agent_v1_RunFailed, RunFailed__Output as _workbench_agent_v1_RunFailed__Output } from '../../../workbench/agent/v1/RunFailed.ts';
import type { RunCancelled as _workbench_agent_v1_RunCancelled, RunCancelled__Output as _workbench_agent_v1_RunCancelled__Output } from '../../../workbench/agent/v1/RunCancelled.ts';
import type { RunToolStart as _workbench_agent_v1_RunToolStart, RunToolStart__Output as _workbench_agent_v1_RunToolStart__Output } from '../../../workbench/agent/v1/RunToolStart.ts';
import type { RunToolUpdate as _workbench_agent_v1_RunToolUpdate, RunToolUpdate__Output as _workbench_agent_v1_RunToolUpdate__Output } from '../../../workbench/agent/v1/RunToolUpdate.ts';
import type { RunToolEnd as _workbench_agent_v1_RunToolEnd, RunToolEnd__Output as _workbench_agent_v1_RunToolEnd__Output } from '../../../workbench/agent/v1/RunToolEnd.ts';
import type { SandboxLeaseRequest as _workbench_agent_v1_SandboxLeaseRequest, SandboxLeaseRequest__Output as _workbench_agent_v1_SandboxLeaseRequest__Output } from '../../../workbench/agent/v1/SandboxLeaseRequest.ts';
import type { ToolApprovalRequest as _workbench_agent_v1_ToolApprovalRequest, ToolApprovalRequest__Output as _workbench_agent_v1_ToolApprovalRequest__Output } from '../../../workbench/agent/v1/ToolApprovalRequest.ts';
import type { RunPlanStepUpdate as _workbench_agent_v1_RunPlanStepUpdate, RunPlanStepUpdate__Output as _workbench_agent_v1_RunPlanStepUpdate__Output } from '../../../workbench/agent/v1/RunPlanStepUpdate.ts';
import type { AppToolRequest as _workbench_agent_v1_AppToolRequest, AppToolRequest__Output as _workbench_agent_v1_AppToolRequest__Output } from '../../../workbench/agent/v1/AppToolRequest.ts';
import type { ContextCheckpoint as _workbench_agent_v1_ContextCheckpoint, ContextCheckpoint__Output as _workbench_agent_v1_ContextCheckpoint__Output } from '../../../workbench/agent/v1/ContextCheckpoint.ts';
import type { TraceSpanEvent as _workbench_agent_v1_TraceSpanEvent, TraceSpanEvent__Output as _workbench_agent_v1_TraceSpanEvent__Output } from '../../../workbench/agent/v1/TraceSpanEvent.ts';
import type { Long } from '@grpc/proto-loader';

export interface RuntimeEvent {
  'schemaVersion'?: (number);
  'runId'?: (string);
  'runtimeSeq'?: (number | string | Long);
  'started'?: (_workbench_agent_v1_RunStarted | null);
  'textDelta'?: (_workbench_agent_v1_RunTextDelta | null);
  'messageEnd'?: (_workbench_agent_v1_RunMessageEnd | null);
  'usage'?: (_workbench_agent_v1_RunUsage | null);
  'completed'?: (_workbench_agent_v1_RunCompleted | null);
  'failed'?: (_workbench_agent_v1_RunFailed | null);
  'cancelled'?: (_workbench_agent_v1_RunCancelled | null);
  'toolStart'?: (_workbench_agent_v1_RunToolStart | null);
  'toolUpdate'?: (_workbench_agent_v1_RunToolUpdate | null);
  'toolEnd'?: (_workbench_agent_v1_RunToolEnd | null);
  'sandboxLeaseRequest'?: (_workbench_agent_v1_SandboxLeaseRequest | null);
  'toolApprovalRequest'?: (_workbench_agent_v1_ToolApprovalRequest | null);
  'planStepUpdate'?: (_workbench_agent_v1_RunPlanStepUpdate | null);
  'appToolRequest'?: (_workbench_agent_v1_AppToolRequest | null);
  'checkpoint'?: (_workbench_agent_v1_ContextCheckpoint | null);
  'traceSpan'?: (_workbench_agent_v1_TraceSpanEvent | null);
  'payload'?: "started"|"textDelta"|"messageEnd"|"usage"|"completed"|"failed"|"cancelled"|"toolStart"|"toolUpdate"|"toolEnd"|"sandboxLeaseRequest"|"toolApprovalRequest"|"planStepUpdate"|"appToolRequest"|"checkpoint"|"traceSpan";
}

export interface RuntimeEvent__Output {
  'schemaVersion': (number);
  'runId': (string);
  'runtimeSeq': (string);
  'started'?: (_workbench_agent_v1_RunStarted__Output | null);
  'textDelta'?: (_workbench_agent_v1_RunTextDelta__Output | null);
  'messageEnd'?: (_workbench_agent_v1_RunMessageEnd__Output | null);
  'usage'?: (_workbench_agent_v1_RunUsage__Output | null);
  'completed'?: (_workbench_agent_v1_RunCompleted__Output | null);
  'failed'?: (_workbench_agent_v1_RunFailed__Output | null);
  'cancelled'?: (_workbench_agent_v1_RunCancelled__Output | null);
  'toolStart'?: (_workbench_agent_v1_RunToolStart__Output | null);
  'toolUpdate'?: (_workbench_agent_v1_RunToolUpdate__Output | null);
  'toolEnd'?: (_workbench_agent_v1_RunToolEnd__Output | null);
  'sandboxLeaseRequest'?: (_workbench_agent_v1_SandboxLeaseRequest__Output | null);
  'toolApprovalRequest'?: (_workbench_agent_v1_ToolApprovalRequest__Output | null);
  'planStepUpdate'?: (_workbench_agent_v1_RunPlanStepUpdate__Output | null);
  'appToolRequest'?: (_workbench_agent_v1_AppToolRequest__Output | null);
  'checkpoint'?: (_workbench_agent_v1_ContextCheckpoint__Output | null);
  'traceSpan'?: (_workbench_agent_v1_TraceSpanEvent__Output | null);
  'payload'?: "started"|"textDelta"|"messageEnd"|"usage"|"completed"|"failed"|"cancelled"|"toolStart"|"toolUpdate"|"toolEnd"|"sandboxLeaseRequest"|"toolApprovalRequest"|"planStepUpdate"|"appToolRequest"|"checkpoint"|"traceSpan";
}
