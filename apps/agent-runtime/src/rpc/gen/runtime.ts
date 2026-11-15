import type * as grpc from '@grpc/grpc-js';
import type { MessageTypeDefinition } from '@grpc/proto-loader';

import type { CatalogModel as _workbench_agent_v1_CatalogModel, CatalogModel__Output as _workbench_agent_v1_CatalogModel__Output } from './workbench/agent/v1/CatalogModel.ts';
import type { CatalogResponse as _workbench_agent_v1_CatalogResponse, CatalogResponse__Output as _workbench_agent_v1_CatalogResponse__Output } from './workbench/agent/v1/CatalogResponse.ts';
import type { HealthRequest as _workbench_agent_v1_HealthRequest, HealthRequest__Output as _workbench_agent_v1_HealthRequest__Output } from './workbench/agent/v1/HealthRequest.ts';
import type { HealthResponse as _workbench_agent_v1_HealthResponse, HealthResponse__Output as _workbench_agent_v1_HealthResponse__Output } from './workbench/agent/v1/HealthResponse.ts';
import type { ModelRuntimeClient as _workbench_agent_v1_ModelRuntimeClient, ModelRuntimeDefinition as _workbench_agent_v1_ModelRuntimeDefinition } from './workbench/agent/v1/ModelRuntime.ts';
import type { ModelSnapshot as _workbench_agent_v1_ModelSnapshot, ModelSnapshot__Output as _workbench_agent_v1_ModelSnapshot__Output } from './workbench/agent/v1/ModelSnapshot.ts';
import type { ProbeCheck as _workbench_agent_v1_ProbeCheck, ProbeCheck__Output as _workbench_agent_v1_ProbeCheck__Output } from './workbench/agent/v1/ProbeCheck.ts';
import type { ProbeResponse as _workbench_agent_v1_ProbeResponse, ProbeResponse__Output as _workbench_agent_v1_ProbeResponse__Output } from './workbench/agent/v1/ProbeResponse.ts';
import type { ProviderSnapshot as _workbench_agent_v1_ProviderSnapshot, ProviderSnapshot__Output as _workbench_agent_v1_ProviderSnapshot__Output } from './workbench/agent/v1/ProviderSnapshot.ts';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  workbench: {
    agent: {
      v1: {
        CatalogModel: MessageTypeDefinition<_workbench_agent_v1_CatalogModel, _workbench_agent_v1_CatalogModel__Output>
        CatalogResponse: MessageTypeDefinition<_workbench_agent_v1_CatalogResponse, _workbench_agent_v1_CatalogResponse__Output>
        HealthRequest: MessageTypeDefinition<_workbench_agent_v1_HealthRequest, _workbench_agent_v1_HealthRequest__Output>
        HealthResponse: MessageTypeDefinition<_workbench_agent_v1_HealthResponse, _workbench_agent_v1_HealthResponse__Output>
        ModelRuntime: SubtypeConstructor<typeof grpc.Client, _workbench_agent_v1_ModelRuntimeClient> & { service: _workbench_agent_v1_ModelRuntimeDefinition }
        ModelSnapshot: MessageTypeDefinition<_workbench_agent_v1_ModelSnapshot, _workbench_agent_v1_ModelSnapshot__Output>
        ProbeCheck: MessageTypeDefinition<_workbench_agent_v1_ProbeCheck, _workbench_agent_v1_ProbeCheck__Output>
        ProbeResponse: MessageTypeDefinition<_workbench_agent_v1_ProbeResponse, _workbench_agent_v1_ProbeResponse__Output>
        ProviderSnapshot: MessageTypeDefinition<_workbench_agent_v1_ProviderSnapshot, _workbench_agent_v1_ProviderSnapshot__Output>
      }
    }
  }
}

