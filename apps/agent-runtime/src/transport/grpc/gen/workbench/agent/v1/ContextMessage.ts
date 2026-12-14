// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { ContextPart as _workbench_agent_v1_ContextPart, ContextPart__Output as _workbench_agent_v1_ContextPart__Output } from '../../../workbench/agent/v1/ContextPart.ts';
import type { Long } from '@grpc/proto-loader';

export interface ContextMessage {
  'messageId'?: (string);
  'role'?: (string);
  'parts'?: (_workbench_agent_v1_ContextPart)[];
  'status'?: (string);
  'seq'?: (number | string | Long);
}

export interface ContextMessage__Output {
  'messageId': (string);
  'role': (string);
  'parts': (_workbench_agent_v1_ContextPart__Output)[];
  'status': (string);
  'seq': (string);
}
