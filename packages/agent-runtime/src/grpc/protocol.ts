import { loadPackageDefinition } from "@grpc/grpc-js";
import { loadSync } from "@grpc/proto-loader";
import { fileURLToPath } from "node:url";
import type { ProtoGrpcType } from "../generated/agent_runtime.ts";

const protoPath = fileURLToPath(
    new URL("../../../../proto/agent_runtime.proto", import.meta.url)
)

const definition = loadSync(
    protoPath, {
        arrays: true,
        longs: String
    }
)

const proto = loadPackageDefinition(definition) as unknown as ProtoGrpcType

export const agentRuntime = proto.workbench.agent.v1.AgentRuntime