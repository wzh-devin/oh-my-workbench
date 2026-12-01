import * as grpc from "@grpc/grpc-js"
import {
  RUN_ERROR_KIND,
  RUN_EVENT_TYPE,
  RunError,
  RunTransportError,
  type AgentRuntime,
  type RunEvent,
  type RunInput,
} from "../../runtime/types.ts"
import type { ExecuteRunRequest__Output } from "./gen/workbench/agent/v1/ExecuteRunRequest.ts"
import type { RunRuntimeHandlers } from "./gen/workbench/agent/v1/RunRuntime.ts"
import type { RuntimeEvent } from "./gen/workbench/agent/v1/RuntimeEvent.ts"
import { bindCallAbort } from "./model-handler.ts"

function toRunInput(request: ExecuteRunRequest__Output): RunInput {
  if (!request.model || !request.model.provider) {
    throw new RunError(RUN_ERROR_KIND.INVALID)
  }
  const provider = request.model.provider
  return {
    runId: request.runId,
    sessionId: request.sessionId,
    userMessageId: request.userMessageId,
    assistantMessageId: request.assistantMessageId,
    model: {
      provider: {
        providerId: provider.providerId,
        configRevision: provider.configRevision,
        protocol: provider.protocol,
        configJson: provider.configJson,
        credentialsJson: provider.credentialsJson,
      },
      modelConfigId: request.model.modelConfigId,
      modelId: request.model.modelId,
      configRevision: request.model.configRevision,
      configJson: request.model.configJson,
      checks: request.model.checks,
    },
    context: request.context.map((message) => ({
      messageId: message.messageId,
      role: message.role,
      parts: message.parts.map((part) => ({
        type: part.type,
        text: part.text,
      })),
    })),
    promptVersion: request.promptVersion,
    deadlineUnixMs: Number(request.deadlineUnixMs),
  }
}

function toProtoEvent(event: RunEvent): RuntimeEvent {
  const base = {
    schemaVersion: event.schemaVersion,
    runId: event.runId,
    runtimeSeq: String(event.runtimeSeq),
  }
  switch (event.type) {
    case RUN_EVENT_TYPE.STARTED:
      return { ...base, started: {} }
    case RUN_EVENT_TYPE.TEXT_DELTA:
      return {
        ...base,
        textDelta: { partIndex: event.partIndex, text: event.text },
      }
    case RUN_EVENT_TYPE.MESSAGE_END:
      return { ...base, messageEnd: {} }
    case RUN_EVENT_TYPE.USAGE:
      return { ...base, usage: event.usage }
    case RUN_EVENT_TYPE.COMPLETED:
      return { ...base, completed: { finishReason: event.finishReason } }
    case RUN_EVENT_TYPE.FAILED:
      return { ...base, failed: { code: event.code, message: event.message } }
    case RUN_EVENT_TYPE.CANCELLED:
      return { ...base, cancelled: {} }
  }
}

function writeEvent(
  call: Parameters<RunRuntimeHandlers["ExecuteRun"]>[0],
  event: RuntimeEvent,
  signal: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted || call.cancelled) {
      reject(new RunTransportError())
      return
    }
    const stop = () => finish(new RunTransportError())
    let settled = false
    const finish = (error?: Error | null) => {
      if (settled) return
      settled = true
      signal.removeEventListener("abort", stop)
      if (error) reject(new RunTransportError())
      else resolve()
    }
    signal.addEventListener("abort", stop, { once: true })
    try {
      // 等待实际写入回调，避免流式事件在 gRPC 写入缓慢时无限排队。
      call.write(event, finish)
    } catch {
      finish(new RunTransportError())
    }
  })
}

function streamError(error: unknown): grpc.ServerErrorResponse {
  const kind = error instanceof RunError ? error.kind : undefined
  const code =
    kind === RUN_ERROR_KIND.INVALID
      ? grpc.status.INVALID_ARGUMENT
      : kind === RUN_ERROR_KIND.BUSY
        ? grpc.status.RESOURCE_EXHAUSTED
        : kind === RUN_ERROR_KIND.UNAVAILABLE
          ? grpc.status.UNAVAILABLE
          : grpc.status.INTERNAL
  return Object.assign(
    new Error(
      error instanceof RunError ? error.message : "模型运行服务暂不可用"
    ),
    {
      code,
      details:
        error instanceof RunError ? error.message : "模型运行服务暂不可用",
    }
  )
}

export function createRunHandlers(runtime: AgentRuntime): RunRuntimeHandlers {
  return {
    ExecuteRun(call) {
      const { signal, cleanup } = bindCallAbort(call)
      void Promise.resolve()
        .then(() => toRunInput(call.request))
        .then((input) =>
          runtime.executeRun(input, signal, (event) =>
            writeEvent(call, toProtoEvent(event), signal)
          )
        )
        .then(
          () => {
            if (!signal.aborted && !call.cancelled) call.end()
          },
          (error: unknown) => {
            if (!signal.aborted && !call.cancelled) {
              call.emit("error", streamError(error))
            }
          }
        )
        .finally(cleanup)
    },

    CancelRun(call, callback) {
      if (!call.request.runId) {
        callback(streamError(new RunError(RUN_ERROR_KIND.INVALID)))
        return
      }
      callback(null, { accepted: runtime.cancelRun(call.request.runId) })
    },
  }
}
