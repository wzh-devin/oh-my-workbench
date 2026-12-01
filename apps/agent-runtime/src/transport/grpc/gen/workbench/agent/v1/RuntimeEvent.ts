// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { RunStarted as _workbench_agent_v1_RunStarted, RunStarted__Output as _workbench_agent_v1_RunStarted__Output } from '../../../workbench/agent/v1/RunStarted.ts';
import type { RunTextDelta as _workbench_agent_v1_RunTextDelta, RunTextDelta__Output as _workbench_agent_v1_RunTextDelta__Output } from '../../../workbench/agent/v1/RunTextDelta.ts';
import type { RunMessageEnd as _workbench_agent_v1_RunMessageEnd, RunMessageEnd__Output as _workbench_agent_v1_RunMessageEnd__Output } from '../../../workbench/agent/v1/RunMessageEnd.ts';
import type { RunUsage as _workbench_agent_v1_RunUsage, RunUsage__Output as _workbench_agent_v1_RunUsage__Output } from '../../../workbench/agent/v1/RunUsage.ts';
import type { RunCompleted as _workbench_agent_v1_RunCompleted, RunCompleted__Output as _workbench_agent_v1_RunCompleted__Output } from '../../../workbench/agent/v1/RunCompleted.ts';
import type { RunFailed as _workbench_agent_v1_RunFailed, RunFailed__Output as _workbench_agent_v1_RunFailed__Output } from '../../../workbench/agent/v1/RunFailed.ts';
import type { RunCancelled as _workbench_agent_v1_RunCancelled, RunCancelled__Output as _workbench_agent_v1_RunCancelled__Output } from '../../../workbench/agent/v1/RunCancelled.ts';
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
  'payload'?: "started"|"textDelta"|"messageEnd"|"usage"|"completed"|"failed"|"cancelled";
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
  'payload'?: "started"|"textDelta"|"messageEnd"|"usage"|"completed"|"failed"|"cancelled";
}
