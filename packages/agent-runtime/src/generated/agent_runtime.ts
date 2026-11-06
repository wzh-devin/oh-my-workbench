import type * as grpc from '@grpc/grpc-js';
import type { MessageTypeDefinition } from '@grpc/proto-loader';

import type { AgentRuntimeClient as _workbench_agent_v1_AgentRuntimeClient, AgentRuntimeDefinition as _workbench_agent_v1_AgentRuntimeDefinition } from './workbench/agent/v1/AgentRuntime.ts';
import type { CreateSessionRequest as _workbench_agent_v1_CreateSessionRequest, CreateSessionRequest__Output as _workbench_agent_v1_CreateSessionRequest__Output } from './workbench/agent/v1/CreateSessionRequest.ts';
import type { CreateSessionResponse as _workbench_agent_v1_CreateSessionResponse, CreateSessionResponse__Output as _workbench_agent_v1_CreateSessionResponse__Output } from './workbench/agent/v1/CreateSessionResponse.ts';
import type { ModelConfig as _workbench_agent_v1_ModelConfig, ModelConfig__Output as _workbench_agent_v1_ModelConfig__Output } from './workbench/agent/v1/ModelConfig.ts';
import type { RuntimeModelConfig as _workbench_agent_v1_RuntimeModelConfig, RuntimeModelConfig__Output as _workbench_agent_v1_RuntimeModelConfig__Output } from './workbench/agent/v1/RuntimeModelConfig.ts';
import type { SendMessageRequest as _workbench_agent_v1_SendMessageRequest, SendMessageRequest__Output as _workbench_agent_v1_SendMessageRequest__Output } from './workbench/agent/v1/SendMessageRequest.ts';
import type { SendMessageResponse as _workbench_agent_v1_SendMessageResponse, SendMessageResponse__Output as _workbench_agent_v1_SendMessageResponse__Output } from './workbench/agent/v1/SendMessageResponse.ts';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  workbench: {
    agent: {
      v1: {
        AgentRuntime: SubtypeConstructor<typeof grpc.Client, _workbench_agent_v1_AgentRuntimeClient> & { service: _workbench_agent_v1_AgentRuntimeDefinition }
        CreateSessionRequest: MessageTypeDefinition<_workbench_agent_v1_CreateSessionRequest, _workbench_agent_v1_CreateSessionRequest__Output>
        CreateSessionResponse: MessageTypeDefinition<_workbench_agent_v1_CreateSessionResponse, _workbench_agent_v1_CreateSessionResponse__Output>
        ModelConfig: MessageTypeDefinition<_workbench_agent_v1_ModelConfig, _workbench_agent_v1_ModelConfig__Output>
        RuntimeModelConfig: MessageTypeDefinition<_workbench_agent_v1_RuntimeModelConfig, _workbench_agent_v1_RuntimeModelConfig__Output>
        SendMessageRequest: MessageTypeDefinition<_workbench_agent_v1_SendMessageRequest, _workbench_agent_v1_SendMessageRequest__Output>
        SendMessageResponse: MessageTypeDefinition<_workbench_agent_v1_SendMessageResponse, _workbench_agent_v1_SendMessageResponse__Output>
      }
    }
  }
}

