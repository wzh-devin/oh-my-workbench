// Original file: ../../proto/agent_runtime.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CreateSessionRequest as _workbench_agent_v1_CreateSessionRequest, CreateSessionRequest__Output as _workbench_agent_v1_CreateSessionRequest__Output } from '../../../workbench/agent/v1/CreateSessionRequest.ts';
import type { CreateSessionResponse as _workbench_agent_v1_CreateSessionResponse, CreateSessionResponse__Output as _workbench_agent_v1_CreateSessionResponse__Output } from '../../../workbench/agent/v1/CreateSessionResponse.ts';
import type { SendMessageRequest as _workbench_agent_v1_SendMessageRequest, SendMessageRequest__Output as _workbench_agent_v1_SendMessageRequest__Output } from '../../../workbench/agent/v1/SendMessageRequest.ts';
import type { SendMessageResponse as _workbench_agent_v1_SendMessageResponse, SendMessageResponse__Output as _workbench_agent_v1_SendMessageResponse__Output } from '../../../workbench/agent/v1/SendMessageResponse.ts';

export interface AgentRuntimeClient extends grpc.Client {
  CreateSession(argument: _workbench_agent_v1_CreateSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _workbench_agent_v1_CreateSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _workbench_agent_v1_CreateSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  CreateSession(argument: _workbench_agent_v1_CreateSessionRequest, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _workbench_agent_v1_CreateSessionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _workbench_agent_v1_CreateSessionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _workbench_agent_v1_CreateSessionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  createSession(argument: _workbench_agent_v1_CreateSessionRequest, callback: grpc.requestCallback<_workbench_agent_v1_CreateSessionResponse__Output>): grpc.ClientUnaryCall;
  
  SendMessage(argument: _workbench_agent_v1_SendMessageRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  SendMessage(argument: _workbench_agent_v1_SendMessageRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  SendMessage(argument: _workbench_agent_v1_SendMessageRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  SendMessage(argument: _workbench_agent_v1_SendMessageRequest, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  sendMessage(argument: _workbench_agent_v1_SendMessageRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  sendMessage(argument: _workbench_agent_v1_SendMessageRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  sendMessage(argument: _workbench_agent_v1_SendMessageRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  sendMessage(argument: _workbench_agent_v1_SendMessageRequest, callback: grpc.requestCallback<_workbench_agent_v1_SendMessageResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface AgentRuntimeHandlers extends grpc.UntypedServiceImplementation {
  CreateSession: grpc.handleUnaryCall<_workbench_agent_v1_CreateSessionRequest__Output, _workbench_agent_v1_CreateSessionResponse>;
  
  SendMessage: grpc.handleUnaryCall<_workbench_agent_v1_SendMessageRequest__Output, _workbench_agent_v1_SendMessageResponse>;
  
}

export interface AgentRuntimeDefinition extends grpc.ServiceDefinition {
  CreateSession: MethodDefinition<_workbench_agent_v1_CreateSessionRequest, _workbench_agent_v1_CreateSessionResponse, _workbench_agent_v1_CreateSessionRequest__Output, _workbench_agent_v1_CreateSessionResponse__Output>
  SendMessage: MethodDefinition<_workbench_agent_v1_SendMessageRequest, _workbench_agent_v1_SendMessageResponse, _workbench_agent_v1_SendMessageRequest__Output, _workbench_agent_v1_SendMessageResponse__Output>
}
