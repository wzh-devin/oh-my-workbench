// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { ProbeCheck as _workbench_agent_v1_ProbeCheck, ProbeCheck__Output as _workbench_agent_v1_ProbeCheck__Output } from '../../../workbench/agent/v1/ProbeCheck.ts';

export interface ProbeResponse {
  'adapterRevision'?: (string);
  'checks'?: (_workbench_agent_v1_ProbeCheck)[];
}

export interface ProbeResponse__Output {
  'adapterRevision': (string);
  'checks': (_workbench_agent_v1_ProbeCheck__Output)[];
}
