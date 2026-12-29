// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { ModelSnapshot as _workbench_agent_v1_ModelSnapshot, ModelSnapshot__Output as _workbench_agent_v1_ModelSnapshot__Output } from '../../../workbench/agent/v1/ModelSnapshot.ts';
import type { ContextMessage as _workbench_agent_v1_ContextMessage, ContextMessage__Output as _workbench_agent_v1_ContextMessage__Output } from '../../../workbench/agent/v1/ContextMessage.ts';
import type { WorkspaceBinding as _workbench_agent_v1_WorkspaceBinding, WorkspaceBinding__Output as _workbench_agent_v1_WorkspaceBinding__Output } from '../../../workbench/agent/v1/WorkspaceBinding.ts';
import type { AppManifest as _workbench_agent_v1_AppManifest, AppManifest__Output as _workbench_agent_v1_AppManifest__Output } from '../../../workbench/agent/v1/AppManifest.ts';
import type { ContextCheckpoint as _workbench_agent_v1_ContextCheckpoint, ContextCheckpoint__Output as _workbench_agent_v1_ContextCheckpoint__Output } from '../../../workbench/agent/v1/ContextCheckpoint.ts';
import type { SkillManifest as _workbench_agent_v1_SkillManifest, SkillManifest__Output as _workbench_agent_v1_SkillManifest__Output } from '../../../workbench/agent/v1/SkillManifest.ts';
import type { McpServerManifest as _workbench_agent_v1_McpServerManifest, McpServerManifest__Output as _workbench_agent_v1_McpServerManifest__Output } from '../../../workbench/agent/v1/McpServerManifest.ts';
import type { AppDirectoryEntry as _workbench_agent_v1_AppDirectoryEntry, AppDirectoryEntry__Output as _workbench_agent_v1_AppDirectoryEntry__Output } from '../../../workbench/agent/v1/AppDirectoryEntry.ts';
import type { AppTool as _workbench_agent_v1_AppTool, AppTool__Output as _workbench_agent_v1_AppTool__Output } from '../../../workbench/agent/v1/AppTool.ts';
import type { Long } from '@grpc/proto-loader';

export interface ExecuteRunRequest {
  'runId'?: (string);
  'sessionId'?: (string);
  'userMessageId'?: (string);
  'assistantMessageId'?: (string);
  'model'?: (_workbench_agent_v1_ModelSnapshot | null);
  'context'?: (_workbench_agent_v1_ContextMessage)[];
  'promptVersion'?: (string);
  'deadlineUnixMs'?: (number | string | Long);
  'workspace'?: (_workbench_agent_v1_WorkspaceBinding | null);
  'approvalMode'?: (string);
  'planSteps'?: (string)[];
  'apps'?: (_workbench_agent_v1_AppManifest)[];
  'checkpoint'?: (_workbench_agent_v1_ContextCheckpoint | null);
  'lastContextTokens'?: (number | string | Long);
  'historyTruncated'?: (boolean);
  'skills'?: (_workbench_agent_v1_SkillManifest)[];
  'mcpServers'?: (_workbench_agent_v1_McpServerManifest)[];
  'appDirectory'?: (_workbench_agent_v1_AppDirectoryEntry)[];
  'appStatusJson'?: (string);
  'appInspection'?: (_workbench_agent_v1_AppTool | null);
  'appManagement'?: (_workbench_agent_v1_AppTool | null);
  'appCreation'?: (_workbench_agent_v1_AppTool | null);
  'awaitAppPublication'?: (boolean);
  'appPublication'?: (_workbench_agent_v1_AppTool | null);
}

export interface ExecuteRunRequest__Output {
  'runId': (string);
  'sessionId': (string);
  'userMessageId': (string);
  'assistantMessageId': (string);
  'model': (_workbench_agent_v1_ModelSnapshot__Output | null);
  'context': (_workbench_agent_v1_ContextMessage__Output)[];
  'promptVersion': (string);
  'deadlineUnixMs': (string);
  'workspace': (_workbench_agent_v1_WorkspaceBinding__Output | null);
  'approvalMode': (string);
  'planSteps': (string)[];
  'apps': (_workbench_agent_v1_AppManifest__Output)[];
  'checkpoint': (_workbench_agent_v1_ContextCheckpoint__Output | null);
  'lastContextTokens': (string);
  'historyTruncated': (boolean);
  'skills': (_workbench_agent_v1_SkillManifest__Output)[];
  'mcpServers': (_workbench_agent_v1_McpServerManifest__Output)[];
  'appDirectory': (_workbench_agent_v1_AppDirectoryEntry__Output)[];
  'appStatusJson': (string);
  'appInspection': (_workbench_agent_v1_AppTool__Output | null);
  'appManagement': (_workbench_agent_v1_AppTool__Output | null);
  'appCreation': (_workbench_agent_v1_AppTool__Output | null);
  'awaitAppPublication': (boolean);
  'appPublication': (_workbench_agent_v1_AppTool__Output | null);
}
