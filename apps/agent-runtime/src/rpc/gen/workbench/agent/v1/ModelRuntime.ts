// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CatalogResponse as _workbench_agent_v1_CatalogResponse, CatalogResponse__Output as _workbench_agent_v1_CatalogResponse__Output } from '../../../workbench/agent/v1/CatalogResponse.ts';
import type { HealthRequest as _workbench_agent_v1_HealthRequest, HealthRequest__Output as _workbench_agent_v1_HealthRequest__Output } from '../../../workbench/agent/v1/HealthRequest.ts';
import type { HealthResponse as _workbench_agent_v1_HealthResponse, HealthResponse__Output as _workbench_agent_v1_HealthResponse__Output } from '../../../workbench/agent/v1/HealthResponse.ts';
import type { ModelSnapshot as _workbench_agent_v1_ModelSnapshot, ModelSnapshot__Output as _workbench_agent_v1_ModelSnapshot__Output } from '../../../workbench/agent/v1/ModelSnapshot.ts';
import type { ProbeResponse as _workbench_agent_v1_ProbeResponse, ProbeResponse__Output as _workbench_agent_v1_ProbeResponse__Output } from '../../../workbench/agent/v1/ProbeResponse.ts';
import type { ProviderSnapshot as _workbench_agent_v1_ProviderSnapshot, ProviderSnapshot__Output as _workbench_agent_v1_ProviderSnapshot__Output } from '../../../workbench/agent/v1/ProviderSnapshot.ts';

export interface ModelRuntimeClient extends grpc.Client {
  Health(argument: _workbench_agent_v1_HealthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  Health(argument: _workbench_agent_v1_HealthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  Health(argument: _workbench_agent_v1_HealthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  Health(argument: _workbench_agent_v1_HealthRequest, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  health(argument: _workbench_agent_v1_HealthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  health(argument: _workbench_agent_v1_HealthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  health(argument: _workbench_agent_v1_HealthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  health(argument: _workbench_agent_v1_HealthRequest, callback: grpc.requestCallback<_workbench_agent_v1_HealthResponse__Output>): grpc.ClientUnaryCall;
  
  ListModels(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  ListModels(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  ListModels(argument: _workbench_agent_v1_ProviderSnapshot, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  ListModels(argument: _workbench_agent_v1_ProviderSnapshot, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  listModels(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  listModels(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  listModels(argument: _workbench_agent_v1_ProviderSnapshot, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  listModels(argument: _workbench_agent_v1_ProviderSnapshot, callback: grpc.requestCallback<_workbench_agent_v1_CatalogResponse__Output>): grpc.ClientUnaryCall;
  
  ProbeModel(argument: _workbench_agent_v1_ModelSnapshot, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  ProbeModel(argument: _workbench_agent_v1_ModelSnapshot, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  ProbeModel(argument: _workbench_agent_v1_ModelSnapshot, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  ProbeModel(argument: _workbench_agent_v1_ModelSnapshot, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeModel(argument: _workbench_agent_v1_ModelSnapshot, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeModel(argument: _workbench_agent_v1_ModelSnapshot, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeModel(argument: _workbench_agent_v1_ModelSnapshot, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeModel(argument: _workbench_agent_v1_ModelSnapshot, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  
  ProbeProvider(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  ProbeProvider(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  ProbeProvider(argument: _workbench_agent_v1_ProviderSnapshot, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  ProbeProvider(argument: _workbench_agent_v1_ProviderSnapshot, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeProvider(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeProvider(argument: _workbench_agent_v1_ProviderSnapshot, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeProvider(argument: _workbench_agent_v1_ProviderSnapshot, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  probeProvider(argument: _workbench_agent_v1_ProviderSnapshot, callback: grpc.requestCallback<_workbench_agent_v1_ProbeResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface ModelRuntimeHandlers extends grpc.UntypedServiceImplementation {
  Health: grpc.handleUnaryCall<_workbench_agent_v1_HealthRequest__Output, _workbench_agent_v1_HealthResponse>;
  
  ListModels: grpc.handleUnaryCall<_workbench_agent_v1_ProviderSnapshot__Output, _workbench_agent_v1_CatalogResponse>;
  
  ProbeModel: grpc.handleUnaryCall<_workbench_agent_v1_ModelSnapshot__Output, _workbench_agent_v1_ProbeResponse>;
  
  ProbeProvider: grpc.handleUnaryCall<_workbench_agent_v1_ProviderSnapshot__Output, _workbench_agent_v1_ProbeResponse>;
  
}

export interface ModelRuntimeDefinition extends grpc.ServiceDefinition {
  Health: MethodDefinition<_workbench_agent_v1_HealthRequest, _workbench_agent_v1_HealthResponse, _workbench_agent_v1_HealthRequest__Output, _workbench_agent_v1_HealthResponse__Output>
  ListModels: MethodDefinition<_workbench_agent_v1_ProviderSnapshot, _workbench_agent_v1_CatalogResponse, _workbench_agent_v1_ProviderSnapshot__Output, _workbench_agent_v1_CatalogResponse__Output>
  ProbeModel: MethodDefinition<_workbench_agent_v1_ModelSnapshot, _workbench_agent_v1_ProbeResponse, _workbench_agent_v1_ModelSnapshot__Output, _workbench_agent_v1_ProbeResponse__Output>
  ProbeProvider: MethodDefinition<_workbench_agent_v1_ProviderSnapshot, _workbench_agent_v1_ProbeResponse, _workbench_agent_v1_ProviderSnapshot__Output, _workbench_agent_v1_ProbeResponse__Output>
}
