// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { ProviderSnapshot as _workbench_agent_v1_ProviderSnapshot, ProviderSnapshot__Output as _workbench_agent_v1_ProviderSnapshot__Output } from '../../../workbench/agent/v1/ProviderSnapshot.ts';

export interface ModelSnapshot {
  'provider'?: (_workbench_agent_v1_ProviderSnapshot | null);
  'modelConfigId'?: (string);
  'modelId'?: (string);
  'configRevision'?: (number);
  'configJson'?: (Buffer | Uint8Array | string);
  'checks'?: (string)[];
}

export interface ModelSnapshot__Output {
  'provider': (_workbench_agent_v1_ProviderSnapshot__Output | null);
  'modelConfigId': (string);
  'modelId': (string);
  'configRevision': (number);
  'configJson': (Buffer);
  'checks': (string)[];
}
