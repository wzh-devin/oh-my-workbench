import { Server } from "@grpc/grpc-js";
import type { AgentRuntimeHandlers } from "../generated/workbench/agent/v1/AgentRuntime.ts";
import { agentRuntime } from "./protocol.ts";

export function createGrpcServer(handlers: AgentRuntimeHandlers) {
    const server = new Server()
    server.addService(agentRuntime.service, handlers)
    return server
}