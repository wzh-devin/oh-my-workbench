// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { TestCheck as _workbench_agent_v1_TestCheck, TestCheck__Output as _workbench_agent_v1_TestCheck__Output } from '../../../workbench/agent/v1/TestCheck.ts';

export interface TestResponse {
  'adapterRevision'?: (string);
  'checks'?: (_workbench_agent_v1_TestCheck)[];
}

export interface TestResponse__Output {
  'adapterRevision': (string);
  'checks': (_workbench_agent_v1_TestCheck__Output)[];
}
