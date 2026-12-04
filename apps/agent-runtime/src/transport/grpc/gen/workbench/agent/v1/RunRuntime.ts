// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CancelRunRequest as _workbench_agent_v1_CancelRunRequest, CancelRunRequest__Output as _workbench_agent_v1_CancelRunRequest__Output } from '../../../workbench/agent/v1/CancelRunRequest.ts';
import type { CancelRunResponse as _workbench_agent_v1_CancelRunResponse, CancelRunResponse__Output as _workbench_agent_v1_CancelRunResponse__Output } from '../../../workbench/agent/v1/CancelRunResponse.ts';
import type { RunClientMessage as _workbench_agent_v1_RunClientMessage, RunClientMessage__Output as _workbench_agent_v1_RunClientMessage__Output } from '../../../workbench/agent/v1/RunClientMessage.ts';
import type { RuntimeEvent as _workbench_agent_v1_RuntimeEvent, RuntimeEvent__Output as _workbench_agent_v1_RuntimeEvent__Output } from '../../../workbench/agent/v1/RuntimeEvent.ts';

export interface RunRuntimeClient extends grpc.Client {
  CancelRun(argument: _workbench_agent_v1_CancelRunRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;
  CancelRun(argument: _workbench_agent_v1_CancelRunRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;
  CancelRun(argument: _workbench_agent_v1_CancelRunRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;
  CancelRun(argument: _workbench_agent_v1_CancelRunRequest, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;
  cancelRun(argument: _workbench_agent_v1_CancelRunRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;
  cancelRun(argument: _workbench_agent_v1_CancelRunRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;
  cancelRun(argument: _workbench_agent_v1_CancelRunRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;
  cancelRun(argument: _workbench_agent_v1_CancelRunRequest, callback: grpc.requestCallback<_workbench_agent_v1_CancelRunResponse__Output>): grpc.ClientUnaryCall;

  ExecutePlan(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;
  ExecutePlan(options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;
  executePlan(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;
  executePlan(options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;

  ExecuteRun(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;
  ExecuteRun(options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;
  executeRun(metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;
  executeRun(options?: grpc.CallOptions): grpc.ClientDuplexStream<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent__Output>;

}

export interface RunRuntimeHandlers extends grpc.UntypedServiceImplementation {
  CancelRun: grpc.handleUnaryCall<_workbench_agent_v1_CancelRunRequest__Output, _workbench_agent_v1_CancelRunResponse>;

  ExecutePlan: grpc.handleBidiStreamingCall<_workbench_agent_v1_RunClientMessage__Output, _workbench_agent_v1_RuntimeEvent>;

  ExecuteRun: grpc.handleBidiStreamingCall<_workbench_agent_v1_RunClientMessage__Output, _workbench_agent_v1_RuntimeEvent>;

}

export interface RunRuntimeDefinition extends grpc.ServiceDefinition {
  CancelRun: MethodDefinition<_workbench_agent_v1_CancelRunRequest, _workbench_agent_v1_CancelRunResponse, _workbench_agent_v1_CancelRunRequest__Output, _workbench_agent_v1_CancelRunResponse__Output>
  ExecutePlan: MethodDefinition<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent, _workbench_agent_v1_RunClientMessage__Output, _workbench_agent_v1_RuntimeEvent__Output>
  ExecuteRun: MethodDefinition<_workbench_agent_v1_RunClientMessage, _workbench_agent_v1_RuntimeEvent, _workbench_agent_v1_RunClientMessage__Output, _workbench_agent_v1_RuntimeEvent__Output>
}
