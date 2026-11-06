// Original file: ../../proto/agent_runtime.proto

import type { ModelConfig as _workbench_agent_v1_ModelConfig, ModelConfig__Output as _workbench_agent_v1_ModelConfig__Output } from '../../../workbench/agent/v1/ModelConfig.ts';

export interface RuntimeModelConfig {
  'providerId'?: (string);
  'providerType'?: (string);
  'protocol'?: (string);
  'baseUrl'?: (string);
  'apiKey'?: (string);
  'model'?: (_workbench_agent_v1_ModelConfig | null);
}

export interface RuntimeModelConfig__Output {
  'providerId'?: (string);
  'providerType'?: (string);
  'protocol'?: (string);
  'baseUrl'?: (string);
  'apiKey'?: (string);
  'model'?: (_workbench_agent_v1_ModelConfig__Output);
}
