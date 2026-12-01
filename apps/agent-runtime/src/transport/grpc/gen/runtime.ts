import type * as grpc from '@grpc/grpc-js';
import type { MessageTypeDefinition } from '@grpc/proto-loader';

import type { CancelRunRequest as _workbench_agent_v1_CancelRunRequest, CancelRunRequest__Output as _workbench_agent_v1_CancelRunRequest__Output } from './workbench/agent/v1/CancelRunRequest.ts';
import type { CancelRunResponse as _workbench_agent_v1_CancelRunResponse, CancelRunResponse__Output as _workbench_agent_v1_CancelRunResponse__Output } from './workbench/agent/v1/CancelRunResponse.ts';
import type { CatalogModel as _workbench_agent_v1_CatalogModel, CatalogModel__Output as _workbench_agent_v1_CatalogModel__Output } from './workbench/agent/v1/CatalogModel.ts';
import type { CatalogResponse as _workbench_agent_v1_CatalogResponse, CatalogResponse__Output as _workbench_agent_v1_CatalogResponse__Output } from './workbench/agent/v1/CatalogResponse.ts';
import type { ContextMessage as _workbench_agent_v1_ContextMessage, ContextMessage__Output as _workbench_agent_v1_ContextMessage__Output } from './workbench/agent/v1/ContextMessage.ts';
import type { ContextPart as _workbench_agent_v1_ContextPart, ContextPart__Output as _workbench_agent_v1_ContextPart__Output } from './workbench/agent/v1/ContextPart.ts';
import type { ExecuteRunRequest as _workbench_agent_v1_ExecuteRunRequest, ExecuteRunRequest__Output as _workbench_agent_v1_ExecuteRunRequest__Output } from './workbench/agent/v1/ExecuteRunRequest.ts';
import type { HealthRequest as _workbench_agent_v1_HealthRequest, HealthRequest__Output as _workbench_agent_v1_HealthRequest__Output } from './workbench/agent/v1/HealthRequest.ts';
import type { HealthResponse as _workbench_agent_v1_HealthResponse, HealthResponse__Output as _workbench_agent_v1_HealthResponse__Output } from './workbench/agent/v1/HealthResponse.ts';
import type { ModelRuntimeClient as _workbench_agent_v1_ModelRuntimeClient, ModelRuntimeDefinition as _workbench_agent_v1_ModelRuntimeDefinition } from './workbench/agent/v1/ModelRuntime.ts';
import type { ModelSnapshot as _workbench_agent_v1_ModelSnapshot, ModelSnapshot__Output as _workbench_agent_v1_ModelSnapshot__Output } from './workbench/agent/v1/ModelSnapshot.ts';
import type { ProviderSnapshot as _workbench_agent_v1_ProviderSnapshot, ProviderSnapshot__Output as _workbench_agent_v1_ProviderSnapshot__Output } from './workbench/agent/v1/ProviderSnapshot.ts';
import type { RunCancelled as _workbench_agent_v1_RunCancelled, RunCancelled__Output as _workbench_agent_v1_RunCancelled__Output } from './workbench/agent/v1/RunCancelled.ts';
import type { RunCompleted as _workbench_agent_v1_RunCompleted, RunCompleted__Output as _workbench_agent_v1_RunCompleted__Output } from './workbench/agent/v1/RunCompleted.ts';
import type { RunFailed as _workbench_agent_v1_RunFailed, RunFailed__Output as _workbench_agent_v1_RunFailed__Output } from './workbench/agent/v1/RunFailed.ts';
import type { RunMessageEnd as _workbench_agent_v1_RunMessageEnd, RunMessageEnd__Output as _workbench_agent_v1_RunMessageEnd__Output } from './workbench/agent/v1/RunMessageEnd.ts';
import type { RunRuntimeClient as _workbench_agent_v1_RunRuntimeClient, RunRuntimeDefinition as _workbench_agent_v1_RunRuntimeDefinition } from './workbench/agent/v1/RunRuntime.ts';
import type { RunStarted as _workbench_agent_v1_RunStarted, RunStarted__Output as _workbench_agent_v1_RunStarted__Output } from './workbench/agent/v1/RunStarted.ts';
import type { RunTextDelta as _workbench_agent_v1_RunTextDelta, RunTextDelta__Output as _workbench_agent_v1_RunTextDelta__Output } from './workbench/agent/v1/RunTextDelta.ts';
import type { RunUsage as _workbench_agent_v1_RunUsage, RunUsage__Output as _workbench_agent_v1_RunUsage__Output } from './workbench/agent/v1/RunUsage.ts';
import type { RuntimeEvent as _workbench_agent_v1_RuntimeEvent, RuntimeEvent__Output as _workbench_agent_v1_RuntimeEvent__Output } from './workbench/agent/v1/RuntimeEvent.ts';
import type { TestCheck as _workbench_agent_v1_TestCheck, TestCheck__Output as _workbench_agent_v1_TestCheck__Output } from './workbench/agent/v1/TestCheck.ts';
import type { TestResponse as _workbench_agent_v1_TestResponse, TestResponse__Output as _workbench_agent_v1_TestResponse__Output } from './workbench/agent/v1/TestResponse.ts';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  workbench: {
    agent: {
      v1: {
        CancelRunRequest: MessageTypeDefinition<_workbench_agent_v1_CancelRunRequest, _workbench_agent_v1_CancelRunRequest__Output>
        CancelRunResponse: MessageTypeDefinition<_workbench_agent_v1_CancelRunResponse, _workbench_agent_v1_CancelRunResponse__Output>
        CatalogModel: MessageTypeDefinition<_workbench_agent_v1_CatalogModel, _workbench_agent_v1_CatalogModel__Output>
        CatalogResponse: MessageTypeDefinition<_workbench_agent_v1_CatalogResponse, _workbench_agent_v1_CatalogResponse__Output>
        ContextMessage: MessageTypeDefinition<_workbench_agent_v1_ContextMessage, _workbench_agent_v1_ContextMessage__Output>
        ContextPart: MessageTypeDefinition<_workbench_agent_v1_ContextPart, _workbench_agent_v1_ContextPart__Output>
        ExecuteRunRequest: MessageTypeDefinition<_workbench_agent_v1_ExecuteRunRequest, _workbench_agent_v1_ExecuteRunRequest__Output>
        HealthRequest: MessageTypeDefinition<_workbench_agent_v1_HealthRequest, _workbench_agent_v1_HealthRequest__Output>
        HealthResponse: MessageTypeDefinition<_workbench_agent_v1_HealthResponse, _workbench_agent_v1_HealthResponse__Output>
        ModelRuntime: SubtypeConstructor<typeof grpc.Client, _workbench_agent_v1_ModelRuntimeClient> & { service: _workbench_agent_v1_ModelRuntimeDefinition }
        ModelSnapshot: MessageTypeDefinition<_workbench_agent_v1_ModelSnapshot, _workbench_agent_v1_ModelSnapshot__Output>
        ProviderSnapshot: MessageTypeDefinition<_workbench_agent_v1_ProviderSnapshot, _workbench_agent_v1_ProviderSnapshot__Output>
        RunCancelled: MessageTypeDefinition<_workbench_agent_v1_RunCancelled, _workbench_agent_v1_RunCancelled__Output>
        RunCompleted: MessageTypeDefinition<_workbench_agent_v1_RunCompleted, _workbench_agent_v1_RunCompleted__Output>
        RunFailed: MessageTypeDefinition<_workbench_agent_v1_RunFailed, _workbench_agent_v1_RunFailed__Output>
        RunMessageEnd: MessageTypeDefinition<_workbench_agent_v1_RunMessageEnd, _workbench_agent_v1_RunMessageEnd__Output>
        RunRuntime: SubtypeConstructor<typeof grpc.Client, _workbench_agent_v1_RunRuntimeClient> & { service: _workbench_agent_v1_RunRuntimeDefinition }
        RunStarted: MessageTypeDefinition<_workbench_agent_v1_RunStarted, _workbench_agent_v1_RunStarted__Output>
        RunTextDelta: MessageTypeDefinition<_workbench_agent_v1_RunTextDelta, _workbench_agent_v1_RunTextDelta__Output>
        RunUsage: MessageTypeDefinition<_workbench_agent_v1_RunUsage, _workbench_agent_v1_RunUsage__Output>
        RuntimeEvent: MessageTypeDefinition<_workbench_agent_v1_RuntimeEvent, _workbench_agent_v1_RuntimeEvent__Output>
        TestCheck: MessageTypeDefinition<_workbench_agent_v1_TestCheck, _workbench_agent_v1_TestCheck__Output>
        TestResponse: MessageTypeDefinition<_workbench_agent_v1_TestResponse, _workbench_agent_v1_TestResponse__Output>
      }
    }
  }
}
