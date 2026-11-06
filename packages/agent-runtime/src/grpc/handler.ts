import { status } from "@grpc/grpc-js";
import type { AgentRuntimeHandlers } from "../generated/workbench/agent/v1/AgentRuntime.ts"

export const handlers: AgentRuntimeHandlers = {
    CreateSession(_call, callback) {
        callback({
            code: status.UNIMPLEMENTED,
            details: "CreateSession 尚未实现"
        })
    },

    SendMessage(_call, callback) {
        callback({
            code: status.UNIMPLEMENTED,
            details: "SendMessage 尚未实现",
        })
    }
}