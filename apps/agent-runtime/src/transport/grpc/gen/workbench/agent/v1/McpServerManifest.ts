// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { McpTool as _workbench_agent_v1_McpTool, McpTool__Output as _workbench_agent_v1_McpTool__Output } from '../../../workbench/agent/v1/McpTool.ts';

export interface McpServerManifest {
  'serverId'?: (string);
  'name'?: (string);
  'host'?: (string);
  'source'?: (string);
  'tools'?: (_workbench_agent_v1_McpTool)[];
}

export interface McpServerManifest__Output {
  'serverId': (string);
  'name': (string);
  'host': (string);
  'source': (string);
  'tools': (_workbench_agent_v1_McpTool__Output)[];
}
