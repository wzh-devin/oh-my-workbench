// Original file: ../../proto/agent_runtime.proto

import type { RuntimeModelConfig as _workbench_agent_v1_RuntimeModelConfig, RuntimeModelConfig__Output as _workbench_agent_v1_RuntimeModelConfig__Output } from '../../../workbench/agent/v1/RuntimeModelConfig.ts';

export interface CreateSessionRequest {
  'userId'?: (string);
  'config'?: (_workbench_agent_v1_RuntimeModelConfig | null);
  'toolNames'?: (string)[];
}

export interface CreateSessionRequest__Output {
  'userId'?: (string);
  'config'?: (_workbench_agent_v1_RuntimeModelConfig__Output);
  'toolNames': (string)[];
}
