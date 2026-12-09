import * as grpc from "@grpc/grpc-js"
import { loadSync } from "@grpc/proto-loader"
import { fileURLToPath } from "node:url"
import type { ProviderProbeService } from "../../providers/probe.ts"
import type { AgentRuntime } from "../../runtime/types.ts"
import type { ProtoGrpcType } from "./gen/runtime.ts"
import { createModelHandlers } from "./model-handler.ts"
import { createRunHandlers } from "./run-handler.ts"

const definition = loadSync(
  fileURLToPath(
    new URL(
      "../../../../../contracts/agent-runtime/v1/runtime.proto",
      import.meta.url
    )
  ),
  { longs: String, enums: String, defaults: true, oneofs: true }
)
const proto = grpc.loadPackageDefinition(definition) as unknown as ProtoGrpcType

export function createGrpcServer(
  probes: ProviderProbeService,
  runtime?: AgentRuntime
): grpc.Server {
  const server = new grpc.Server({
    "grpc.max_receive_message_length": 1 << 20,
    "grpc.max_send_message_length": 1 << 20,
  })
  server.addService(
    proto.workbench.agent.v1.ModelRuntime.service,
    createModelHandlers(probes)
  )
  if (runtime) {
    server.addService(
      proto.workbench.agent.v1.RunRuntime.service,
      createRunHandlers(runtime)
    )
  }
  return server
}

export function bindGrpcServer(
  server: grpc.Server,
  socketPath: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    server.bindAsync(
      `unix:${socketPath}`,
      grpc.ServerCredentials.createInsecure(),
      (error) => {
        if (error) reject(error)
        else resolve()
      }
    )
  })
}

export function closeGrpcServer(server: grpc.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.tryShutdown((error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}
