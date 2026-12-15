import { noopTracer, SPAN_STATUS, type RunTracer } from "./observability.ts"
import {
  RUN_ABORT_REASON,
  RUN_ERROR_KIND,
  RUN_EVENT_SCHEMA_VERSION,
  RUN_EVENT_TYPE,
  RUN_FAILURE_CODE,
  RUN_RESULT_STATUS,
  RunError,
  RunTransportError,
  type AgentRuntime,
  type RunEvent,
  type RunInput,
  type RunLoopExecutor,
  type RunPayload,
  type RunResult,
  type TerminalRunEvent,
} from "./types.ts"

/** 单个活动 Run 的内存控制句柄，用于并发互斥与外部取消。 */
type RunHandler = {
  sessionId: string
  controller: AbortController
  settled: boolean
}

/** 校验 Run 必填字段与截止时间；deadlineUnixMs 为 0 表示不设整轮总时长上限（由单步空闲超时与用户取消控制）。 */
function validateInput(input: RunInput): number {
  if (
    !input.runId ||
    !input.sessionId ||
    !input.userMessageId ||
    !input.assistantMessageId ||
    !input.model ||
    !input.model.provider
  ) {
    throw new RunError(RUN_ERROR_KIND.INVALID)
  }
  const deadline = input.deadlineUnixMs ?? 0
  if (!Number.isSafeInteger(deadline) || deadline < 0) {
    throw new RunError(RUN_ERROR_KIND.INVALID)
  }
  return deadline
}

/** 将内部执行终态映射为对外发布的终态事件载荷。 */
function toTerminalEvent(result: RunResult): TerminalRunEvent {
  switch (result.status) {
    case RUN_RESULT_STATUS.COMPLETED:
      return {
        type: RUN_EVENT_TYPE.COMPLETED,
        finishReason: result.finishReason,
      }
    case RUN_RESULT_STATUS.FAILED:
      return {
        type: RUN_EVENT_TYPE.FAILED,
        code: result.code,
        message: result.message,
      }
    case RUN_RESULT_STATUS.CANCELLED:
      return { type: RUN_EVENT_TYPE.CANCELLED }
  }
}

/** 期限到达与用户取消分别发布，保留准确的终态原因。 */
function abortedResult(signal: AbortSignal): RunResult {
  return signal.reason === RUN_ABORT_REASON.DEADLINE
    ? {
        status: RUN_RESULT_STATUS.FAILED,
        code: RUN_FAILURE_CODE.TIMEOUT,
        message: "执行超时",
      }
    : { status: RUN_RESULT_STATUS.CANCELLED }
}

/**
 * 创建 Agent Runtime 调度实例：
 * 负责同 Session/Run 互斥、超时与取消联动、有序事件发布、错误脱敏及资源清理。
 */
export function createAgentRuntime(
  executeLoop: RunLoopExecutor,
  tracer: RunTracer = noopTracer
): AgentRuntime {
  const runMap = new Map<string, RunHandler>()
  const sessionSet = new Set<string>()
  let disposed = false

  return {
    /** 执行单次 Run 的完整生命周期：注册守卫 -> 启动循环 -> 终态收敛 -> 释放资源。 */
    async executeRun(input, transportSignal, publish) {
      const deadline = validateInput(input)
      if (disposed) {
        throw new RunError(RUN_ERROR_KIND.UNAVAILABLE)
      }
      // 同一 runId 或同一 sessionId 不允许重叠执行，避免并发写入冲突。
      if (runMap.has(input.runId) || sessionSet.has(input.sessionId)) {
        throw new RunError(RUN_ERROR_KIND.BUSY)
      }
      const controller = new AbortController()
      const handle: RunHandler = {
        sessionId: input.sessionId,
        controller,
        settled: false,
      }
      runMap.set(input.runId, handle)
      sessionSet.add(input.sessionId)

      const trace = tracer.startTrace(input.runId, {
        sessionId: input.sessionId,
        modelId: input.model.modelId,
      })

      let sequence = 0
      let writing = Promise.resolve()

      /** 串行分配递增 runtimeSeq 并发布事件；传输层写入失败时立即中止本次执行。 */
      const send = (
        payload:
          | { type: typeof RUN_EVENT_TYPE.STARTED }
          | RunPayload
          | TerminalRunEvent
      ): Promise<void> => {
        const event: RunEvent = {
          schemaVersion: RUN_EVENT_SCHEMA_VERSION,
          runId: input.runId,
          runtimeSeq: ++sequence,
          ...payload,
        }
        const next = writing.then(async () => {
          try {
            await publish(event)
          } catch {
            controller.abort(RUN_ABORT_REASON.TRANSPORT)
            throw new RunTransportError()
          }
        })
        writing = next
        return next
      }

      /** 供 Agent Loop 上报运行中事件；Run 已中止时拒绝继续发送。 */
      const emit = (payload: RunPayload): Promise<void> => {
        controller.signal.throwIfAborted()
        return send(payload)
      }

      // 将传输层断连（如 gRPC 取消）联动到内部 AbortController。
      const onTransportAbort = () => {
        controller.abort(RUN_ABORT_REASON.TRANSPORT)
      }
      transportSignal.addEventListener("abort", onTransportAbort, {
        once: true,
      })
      if (transportSignal.aborted) {
        onTransportAbort()
      }

      // 仅在调用方显式指定截止时间（deadline > 0）时挂载强杀定时；长任务默认不设整轮总时长上限。
      let timer: ReturnType<typeof setTimeout> | undefined
      if (deadline > 0) {
        const scheduleDeadline = () => {
          const remaining = deadline - Date.now()
          if (remaining <= 0) {
            controller.abort(RUN_ABORT_REASON.DEADLINE)
            return
          }
          timer = setTimeout(
            scheduleDeadline,
            Math.min(remaining, 2_147_483_647)
          )
          timer.unref()
        }
        scheduleDeadline()
      }

      try {
        if (transportSignal.aborted) {
          trace.end(SPAN_STATUS.CANCELLED)
          return
        }
        await send({ type: RUN_EVENT_TYPE.STARTED })
        controller.signal.throwIfAborted()

        const result = await executeLoop(input, controller.signal, emit)
        // 传输已断开时直接结束，不发送无法送达的假终态事件。
        if (transportSignal.aborted) {
          trace.end(SPAN_STATUS.CANCELLED)
          return
        }

        const finalResult: RunResult = controller.signal.aborted
          ? abortedResult(controller.signal)
          : result
        handle.settled = true
        await send(toTerminalEvent(finalResult))
        trace.end(
          finalResult.status === RUN_RESULT_STATUS.COMPLETED
            ? SPAN_STATUS.OK
            : finalResult.status === RUN_RESULT_STATUS.CANCELLED
              ? SPAN_STATUS.CANCELLED
              : SPAN_STATUS.ERROR
        )
      } catch (error) {
        if (transportSignal.aborted || error instanceof RunTransportError) {
          trace.end(SPAN_STATUS.CANCELLED)
          return
        }
        // 未知异常统一脱敏为固定错误码与文案，禁止暴露原始供应商错误或凭据。
        const result: RunResult = controller.signal.aborted
          ? abortedResult(controller.signal)
          : error instanceof RunError
            ? {
                status: RUN_RESULT_STATUS.FAILED,
                code: error.kind,
                message: error.message,
              }
            : {
                status: RUN_RESULT_STATUS.FAILED,
                code: RUN_FAILURE_CODE.EXECUTION_FAILED,
                message: "模型运行失败",
              }
        handle.settled = true
        await send(toTerminalEvent(result))
        trace.end(
          result.status === RUN_RESULT_STATUS.CANCELLED
            ? SPAN_STATUS.CANCELLED
            : SPAN_STATUS.ERROR
        )
      } finally {
        if (timer !== undefined) clearTimeout(timer)
        transportSignal.removeEventListener("abort", onTransportAbort)
        runMap.delete(input.runId)
        sessionSet.delete(handle.sessionId)
      }
    },

    /** 幂等请求取消指定活动 Run；已终态或不存在时返回 false。 */
    cancelRun(runId) {
      const handle = runMap.get(runId)
      if (!handle || handle.settled) return false
      handle.controller.abort(RUN_ABORT_REASON.CANCELLED)
      return true
    },

    /** 进程关闭时拒收新任务，并向所有运行中的 Run 广播中止信号。 */
    dispose() {
      disposed = true
      for (const handle of runMap.values()) {
        handle.controller.abort(RUN_ABORT_REASON.TRANSPORT)
      }
    },
  }
}
