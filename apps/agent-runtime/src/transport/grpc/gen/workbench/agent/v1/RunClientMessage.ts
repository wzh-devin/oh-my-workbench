// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { ExecuteRunRequest as _workbench_agent_v1_ExecuteRunRequest, ExecuteRunRequest__Output as _workbench_agent_v1_ExecuteRunRequest__Output } from '../../../workbench/agent/v1/ExecuteRunRequest.ts';
import type { SandboxLeaseResponse as _workbench_agent_v1_SandboxLeaseResponse, SandboxLeaseResponse__Output as _workbench_agent_v1_SandboxLeaseResponse__Output } from '../../../workbench/agent/v1/SandboxLeaseResponse.ts';
import type { ToolApprovalDecision as _workbench_agent_v1_ToolApprovalDecision, ToolApprovalDecision__Output as _workbench_agent_v1_ToolApprovalDecision__Output } from '../../../workbench/agent/v1/ToolApprovalDecision.ts';
import type { AppToolResponse as _workbench_agent_v1_AppToolResponse, AppToolResponse__Output as _workbench_agent_v1_AppToolResponse__Output } from '../../../workbench/agent/v1/AppToolResponse.ts';

export interface RunClientMessage {
  'start'?: (_workbench_agent_v1_ExecuteRunRequest | null);
  'sandboxLease'?: (_workbench_agent_v1_SandboxLeaseResponse | null);
  'toolApproval'?: (_workbench_agent_v1_ToolApprovalDecision | null);
  'appToolResponse'?: (_workbench_agent_v1_AppToolResponse | null);
  'payload'?: "start"|"sandboxLease"|"toolApproval"|"appToolResponse";
}

export interface RunClientMessage__Output {
  'start'?: (_workbench_agent_v1_ExecuteRunRequest__Output | null);
  'sandboxLease'?: (_workbench_agent_v1_SandboxLeaseResponse__Output | null);
  'toolApproval'?: (_workbench_agent_v1_ToolApprovalDecision__Output | null);
  'appToolResponse'?: (_workbench_agent_v1_AppToolResponse__Output | null);
  'payload'?: "start"|"sandboxLease"|"toolApproval"|"appToolResponse";
}
