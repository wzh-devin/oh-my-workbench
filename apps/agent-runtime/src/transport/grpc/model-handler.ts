import * as grpc from "@grpc/grpc-js"
import { NotImplementedError, TestFailure } from "../../providers/errors.ts"
import type { ProviderProbeService } from "../../providers/probe.ts"
import type { ModelRuntimeHandlers } from "./gen/workbench/agent/v1/ModelRuntime.ts"

/** 统一把 gRPC call 的取消与截止时间转为 AbortSignal，并在结束后清理资源。 */
export function bindCallAbort(call: {
  cancelled: boolean
  once(event: "cancelled", listener: () => void): unknown
  off(event: "cancelled", listener: () => void): unknown
  getDeadline(): grpc.Deadline
}): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  call.once("cancelled", cancel)
  if (call.cancelled) cancel()

  const deadline = Number(call.getDeadline())
  let timer: ReturnType<typeof setTimeout> | undefined
  const scheduleDeadline = () => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      cancel()
      return
    }
    timer = setTimeout(scheduleDeadline, Math.min(remaining, 2_147_483_647))
    timer.unref()
  }
  if (Number.isFinite(deadline)) scheduleDeadline()

  return {
    signal: controller.signal,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer)
      call.off("cancelled", cancel)
    },
  }
}

function unary<I, O>(
  action: (input: I, signal: AbortSignal) => Promise<O>
): grpc.handleUnaryCall<I, O> {
  return (call, callback) => {
    const { signal, cleanup } = bindCallAbort(call)
    void Promise.resolve()
      .then(() => {
        signal.throwIfAborted()
        return action(call.request, signal)
      })
      .then(
        (result) => {
          if (!signal.aborted) callback(null, result)
        },
        (error: unknown) => {
          if (signal.aborted) return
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
      .finally(cleanup)
  }
}

export function createModelHandlers(
  probes: ProviderProbeService
): ModelRuntimeHandlers {
  return {
    Health: unary(async () => ({ status: "serving" })),
    ListModels: unary(async (input, signal) => ({
      models: await probes.listModels(input, signal),
    })),
    TestProvider: unary((input, signal) => probes.testProvider(input, signal)),
    TestModel: unary((input, signal) => {
      if (!input.provider) throw new Error("missing provider snapshot")
      return probes.testModel({ ...input, provider: input.provider }, signal)
    }),
  }
}
