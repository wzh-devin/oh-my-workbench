// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { AppTool as _workbench_agent_v1_AppTool, AppTool__Output as _workbench_agent_v1_AppTool__Output } from '../../../workbench/agent/v1/AppTool.ts';

export interface AppManifest {
  'appId'?: (string);
  'instructions'?: (string);
  'tools'?: (_workbench_agent_v1_AppTool)[];
}

export interface AppManifest__Output {
  'appId': (string);
  'instructions': (string);
  'tools': (_workbench_agent_v1_AppTool__Output)[];
}
