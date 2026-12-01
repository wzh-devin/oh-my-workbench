// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { ModelSnapshot as _workbench_agent_v1_ModelSnapshot, ModelSnapshot__Output as _workbench_agent_v1_ModelSnapshot__Output } from '../../../workbench/agent/v1/ModelSnapshot.ts';
import type { ContextMessage as _workbench_agent_v1_ContextMessage, ContextMessage__Output as _workbench_agent_v1_ContextMessage__Output } from '../../../workbench/agent/v1/ContextMessage.ts';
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
}
