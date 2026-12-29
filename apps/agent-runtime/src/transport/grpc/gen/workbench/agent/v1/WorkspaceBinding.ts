// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { AppTool as _workbench_agent_v1_AppTool, AppTool__Output as _workbench_agent_v1_AppTool__Output } from '../../../workbench/agent/v1/AppTool.ts';

export interface WorkspaceBinding {
  'workspaceId'?: (string);
  'rootKey'?: (string);
  'storageBaseUrl'?: (string);
  'storageToken'?: (string);
  'sandboxBaseUrl'?: (string);
  'sandboxToken'?: (string);
  'sandboxInventory'?: (_workbench_agent_v1_AppTool | null);
}

export interface WorkspaceBinding__Output {
  'workspaceId': (string);
  'rootKey': (string);
  'storageBaseUrl': (string);
  'storageToken': (string);
  'sandboxBaseUrl': (string);
  'sandboxToken': (string);
  'sandboxInventory': (_workbench_agent_v1_AppTool__Output | null);
}
