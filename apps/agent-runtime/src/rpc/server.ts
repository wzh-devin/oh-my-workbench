import { TestFailure } from "../models/errors.ts"
import * as grpc from "@grpc/grpc-js"
import { loadSync } from "@grpc/proto-loader"
import { fileURLToPath } from "node:url"
import { NotImplementedError } from "../models/types.ts"
import type { ModelService } from "../models/service.ts"
import type { ProtoGrpcType } from "./gen/runtime.ts"
import type { ModelRuntimeHandlers } from "./gen/workbench/agent/v1/ModelRuntime.ts"

const definition = loadSync(
  fileURLToPath(
    new URL(
      "../../../../contracts/agent-runtime/v1/runtime.proto",
      import.meta.url
    )
  ),
  { longs: String, enums: String, defaults: true, oneofs: true }
)
const proto = grpc.loadPackageDefinition(definition) as unknown as ProtoGrpcType

// gRPC 负责传输取消，业务实现接收 AbortSignal，不依赖 gRPC 类型。
function unary<I, O>(
  action: (input: I, signal: AbortSignal) => Promise<O>
): grpc.handleUnaryCall<I, O> {
  return (call, callback) => {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    call.once("cancelled", cancel)
    if (call.cancelled) cancel()

    const deadline = Number(call.getDeadline())
    const timeout = Number.isFinite(deadline)
      ? setTimeout(
          cancel,
          Math.max(0, Math.min(deadline - Date.now(), 2_147_483_647))
        )
      : undefined

    void Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted()
        return action(call.request, controller.signal)
      })
      .then(
        (result) => {
          if (!controller.signal.aborted) callback(null, result)
        },
        (error: unknown) => {
          if (controller.signal.aborted) return
          callback({
            code:
              error instanceof NotImplementedError
                ? grpc.status.UNIMPLEMENTED
                : error instanceof TestFailure
                  ? error.code === "INVALID_CONFIG" ||
                    error.code === "UNSUPPORTED_PROTOCOL"
                    ? grpc.status.INVALID_ARGUMENT
                    : grpc.status.UNAVAILABLE
                  : grpc.status.INTERNAL,
            details:
              error instanceof NotImplementedError
                ? "模型业务尚未实现"
                : "模型运行服务暂不可用",
          })
        }
      )
      .finally(() => {
        if (timeout !== undefined) clearTimeout(timeout)
        call.off("cancelled", cancel)
      })
  }
}

export function createServer(models: ModelService): grpc.Server {
  const handlers: ModelRuntimeHandlers = {
    Health: unary(async () => ({ status: "serving" })),
    ListModels: unary(async (input, signal) => ({
      models: await models.listModels(input, signal),
    })),
    TestProvider: unary((input, signal) => models.testProvider(input, signal)),
    TestModel: unary((input, signal) => {
      if (!input.provider) throw new Error("missing provider snapshot")
      return models.testModel({ ...input, provider: input.provider }, signal)
    }),
  }
  const server = new grpc.Server({
    "grpc.max_receive_message_length": 1 << 20,
    "grpc.max_send_message_length": 1 << 20,
  })
  server.addService(proto.workbench.agent.v1.ModelRuntime.service, handlers)
  return server
}

export function bindServer(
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

export function closeServer(server: grpc.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => server.forceShutdown(), 5_000)
    server.tryShutdown((error) => {
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    })
  })
}
