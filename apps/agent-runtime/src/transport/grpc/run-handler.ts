import crypto from "node:crypto"
import * as grpc from "@grpc/grpc-js"
import { currentToolName } from "@workbench/agent-tools/enums"
import {
  APPROVAL_MODE,
  type ActionInvoker,
  type ApprovalMode,
} from "@workbench/agent-tools"
import {
  RUN_ERROR_KIND,
  RUN_CONTEXT_PART_TYPE,
  RUN_CONTEXT_ROLE,
  RUN_EVENT_SCHEMA_VERSION,
  RUN_EVENT_TYPE,
  RunError,
  RunTransportError,
  type AgentRuntime,
  type RunEvent,
  type RunInput,
} from "../../runtime/types.ts"
import type { ExecuteRunRequest__Output } from "./gen/workbench/agent/v1/ExecuteRunRequest.ts"
import type { RunClientMessage__Output } from "./gen/workbench/agent/v1/RunClientMessage.ts"
import type { RunRuntimeHandlers } from "./gen/workbench/agent/v1/RunRuntime.ts"
import type { RuntimeEvent } from "./gen/workbench/agent/v1/RuntimeEvent.ts"
import { bindCallAbort } from "./model-handler.ts"
import {
  appInstructions,
  appStatusBlock,
  skillBlock,
} from "../../prompt/index.ts"

/** Decode the run snapshot and attach fresh observations only to the current user turn. */
function toRunInput(request: ExecuteRunRequest__Output): RunInput {
  if (!request.model || !request.model.provider) {
    throw new RunError(RUN_ERROR_KIND.INVALID)
  }
  const provider = request.model.provider
  const input: RunInput = {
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
      seq: Number(message.seq),
      role: message.role,
      status: message.status,
      parts: message.parts.map((part) => ({
        type: part.type,
        text: part.text,
        toolName: currentToolName(part.toolName),
        argsJson: part.argsJson,
        output: part.output,
        isError: part.isError,
        toolStatus: part.toolStatus,
        appId: part.appId,
      })),
    })),
    checkpoint: {
      summarySeq: Number(request.checkpoint?.summarySeq ?? 0),
      summary: request.checkpoint?.summary ?? "",
      maskSeq: Number(request.checkpoint?.maskSeq ?? 0),
    },
    lastContextTokens: Number(request.lastContextTokens),
    historyTruncated: request.historyTruncated,
    promptVersion: request.promptVersion,
    planSteps: request.planSteps,
    appDirectory: request.appDirectory,
    deadlineUnixMs: Number(request.deadlineUnixMs),
    workspace:
      request.workspace?.workspaceId &&
      request.workspace.rootKey &&
      request.workspace.storageBaseUrl &&
      request.workspace.storageToken
        ? {
            workspaceId: request.workspace.workspaceId,
            rootKey: request.workspace.rootKey,
            storageBaseUrl: request.workspace.storageBaseUrl,
            storageToken: request.workspace.storageToken,
            sandboxBaseUrl: request.workspace.sandboxBaseUrl || undefined,
            sandboxToken: request.workspace.sandboxToken || undefined,
          }
        : undefined,
  }
  // Avoid changing cached history or replaying yesterday's health as today's status.
  const current = input.context.at(-1)
  if (request.appStatusJson && current?.role === RUN_CONTEXT_ROLE.USER) {
    current.parts.push({
      type: RUN_CONTEXT_PART_TYPE.TEXT,
      text: appStatusBlock(request.appStatusJson),
    })
  }
  return input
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
    case RUN_EVENT_TYPE.TOOL_START:
      return {
        ...base,
        toolStart: {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          argsJson: event.argsJson,
          preparing: event.preparing,
        },
      }
    case RUN_EVENT_TYPE.PLAN_STEP:
      return {
        ...base,
        planStepUpdate: { step: event.step, status: event.status },
      }
    case RUN_EVENT_TYPE.TOOL_UPDATE:
      return {
        ...base,
        toolUpdate: {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          chunk: event.chunk,
        },
      }
    case RUN_EVENT_TYPE.TOOL_END:
      return {
        ...base,
        toolEnd: {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          output: event.output,
          isError: event.isError,
        },
      }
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

function parseApprovalMode(raw: string): ApprovalMode {
  if (raw === APPROVAL_MODE.AUTO || raw === APPROVAL_MODE.FULL) return raw
  return APPROVAL_MODE.ASK
}

/** 将每条双向流的控制帧绑定到本次 Run，断开时清理所有等待者。 */
export function createRunHandlers(runtime: AgentRuntime): RunRuntimeHandlers {
  const handlers = {
    /** 区分规划与执行，共享请求关联和传输清理。 */
    execute(
      call: Parameters<RunRuntimeHandlers["ExecuteRun"]>[0],
      planMode: boolean
    ) {
      const { signal, cleanup } = bindCallAbort(call)
      let started = false
      const pendingLeases = new Map<
        string,
        {
          resolve: (ep: { baseUrl: string; token: string }) => void
          reject: (err: Error) => void
        }
      >()
      const pendingApprovals = new Map<
        string,
        {
          resolve: (decision: { approved: boolean; reason?: string }) => void
          reject: (err: Error) => void
        }
      >()

      const pendingApps = new Map<
        string,
        {
          resolve: (value: { modelData: string; receipt: string }) => void
          reject: (error: Error) => void
        }
      >()
      /** 关闭流时拒绝所有未响应的控制请求。 */
      const rejectAllPending = (err: Error) => {
        for (const pending of pendingApps.values()) pending.reject(err)
        pendingApps.clear()
        for (const pending of pendingLeases.values()) pending.reject(err)
        pendingLeases.clear()
        for (const pending of pendingApprovals.values()) pending.reject(err)
        pendingApprovals.clear()
      }
      signal.addEventListener(
        "abort",
        () => rejectAllPending(new Error("run cancelled")),
        { once: true }
      )

      call.on("data", (msg: RunClientMessage__Output) => {
        if (msg.payload === "appToolResponse" && msg.appToolResponse) {
          const result = msg.appToolResponse
          const pending = pendingApps.get(result.toolCallId)
          if (!pending) return
          pendingApps.delete(result.toolCallId)
          if (result.error) pending.reject(new Error(result.error))
          else pending.resolve(result)
          return
        }
        // 1. 收到 Go 控制面回传的沙箱租约结果
        if (msg.payload === "sandboxLease" && msg.sandboxLease) {
          const lease = msg.sandboxLease
          const pending = pendingLeases.get(lease.requestId)
          if (!pending) return
          pendingLeases.delete(lease.requestId)
          if (lease.error || !lease.baseUrl || !lease.token) {
            pending.reject(new Error(lease.error || "sandbox lease failed"))
          } else {
            pending.resolve({ baseUrl: lease.baseUrl, token: lease.token })
          }
          return
        }

        // 工具审批
        if (msg.payload === "toolApproval" && msg.toolApproval) {
          const decision = msg.toolApproval
          const pending = pendingApprovals.get(decision.approvalId)
          if (!pending) return
          pendingApprovals.delete(decision.approvalId)
          pending.resolve({
            approved: decision.approved,
            reason: decision.reason || undefined,
          })
          return
        }

        // 2. 首帧启动 Run（忽略重复 start）
        if (started || msg.payload !== "start" || !msg.start) return
        started = true

        const startReq = msg.start
        void Promise.resolve()
          .then(() => {
            const input = toRunInput(startReq)
            input.planMode = planMode
            /** 单向控制帧：Go 在会话锁内校验并持久化，不回复。 */
            input.saveCheckpoint = (checkpoint) =>
              writeEvent(
                call,
                {
                  schemaVersion: RUN_EVENT_SCHEMA_VERSION,
                  runId: input.runId,
                  runtimeSeq: "0",
                  checkpoint: {
                    summarySeq: String(checkpoint.summarySeq),
                    summary: checkpoint.summary,
                    maskSeq: String(checkpoint.maskSeq),
                  },
                },
                signal
              )
            /** 单向旁路控制帧：上报执行 Trace Span，发送失败静默忽略，绝不阻断 Run。 */
            input.emitTraceSpan = (span) => {
              if (signal.aborted || call.cancelled) return
              const encode = (value: unknown): Buffer | undefined =>
                value === undefined
                  ? undefined
                  : Buffer.from(JSON.stringify(value), "utf-8")
              void writeEvent(
                call,
                {
                  schemaVersion: RUN_EVENT_SCHEMA_VERSION,
                  runId: input.runId,
                  runtimeSeq: "0",
                  traceSpan: {
                    spanId: span.spanId,
                    parentSpanId: span.parentSpanId ?? "",
                    phase: span.phase,
                    turnIndex: span.turnIndex,
                    lane: span.lane,
                    kind: span.kind,
                    name: span.name,
                    status: span.status,
                    startedAtUnixMs: String(span.startedAtUnixMs),
                    endedAtUnixMs: String(span.endedAtUnixMs ?? 0),
                    ttftMs: String(span.ttftMs ?? 0),
                    summary: span.summary ?? "",
                    attrsJson: encode(span.attrs),
                    payloadJson: encode(span.payload),
                    systemPromptJson:
                      span.systemPrompt !== undefined
                        ? encode(span.systemPrompt)
                        : undefined,
                    toolSchemasJson:
                      span.toolSchemas !== undefined
                        ? encode(span.toolSchemas)
                        : undefined,
                  },
                },
                signal
              ).catch(() => {})
            }
            /** 应用、运行诊断、技能、MCP 和沙箱快照共用经过 Go 授权的操作通道，不申请沙箱租约。 */
            const invoke: ActionInvoker = async (
              toolCallId,
              appMode,
              argsJson,
              reqSignal
            ) => {
              signal.throwIfAborted()
              reqSignal?.throwIfAborted()
              const aborted = () =>
                pendingApps
                  .get(toolCallId)
                  ?.reject(new Error("app tool cancelled"))
              try {
                return await new Promise((resolve, reject) => {
                  pendingApps.set(toolCallId, { resolve, reject })
                  reqSignal?.addEventListener("abort", aborted, {
                    once: true,
                  })
                  void writeEvent(
                    call,
                    {
                      schemaVersion: RUN_EVENT_SCHEMA_VERSION,
                      runId: input.runId,
                      runtimeSeq: "0",
                      appToolRequest: { toolCallId, appMode, argsJson },
                    },
                    signal
                  ).catch(reject)
                })
              } finally {
                reqSignal?.removeEventListener("abort", aborted)
                pendingApps.delete(toolCallId)
              }
            }
            if (!planMode && input.workspace && startReq.appCreation) {
              input.appCreation = { ...startReq.appCreation, invoke }
            }
            if (!planMode && input.workspace && startReq.appPublication) {
              input.appPublication = { ...startReq.appPublication, invoke }
              input.awaitAppPublication = startReq.awaitAppPublication
            }
            if (!planMode && startReq.appManagement) {
              input.appManagement = { ...startReq.appManagement, invoke }
            }
            if (startReq.appInspection) {
              input.appInspection = { ...startReq.appInspection, invoke }
            }
            const inventory = startReq.workspace?.sandboxInventory
            if (input.workspace && inventory) {
              input.sandboxInventory = { ...inventory, invoke }
            }
            if (startReq.apps.length) {
              input.apps = {
                manifests: startReq.apps.map((manifest) => ({
                  ...manifest,
                  instructions: appInstructions(
                    manifest.instructions,
                    planMode
                  ),
                })),
                invoke,
              }
            }
            // Skills arrive as facts; the prompt layer wraps their instructions.
            if (startReq.skills.length) {
              input.skills = {
                skills: startReq.skills.map((skill) => ({
                  ...skill,
                  instructions: skillBlock(skill, skill.instructions),
                })),
                invoke,
              }
            }
            if (startReq.mcpServers.length) {
              input.mcp = { servers: startReq.mcpServers, invoke }
            }
            if (input.workspace && !planMode) {
              input.workspace.approvalMode = parseApprovalMode(
                startReq.approvalMode
              )
              input.workspace.requestApproval = (req, reqSignal) =>
                new Promise((resolve, reject) => {
                  if (signal.aborted || reqSignal?.aborted) {
                    reject(new Error("approval aborted"))
                    return
                  }
                  const approvalId = crypto.randomUUID()
                  pendingApprovals.set(approvalId, { resolve, reject })
                  reqSignal?.addEventListener(
                    "abort",
                    () => {
                      if (pendingApprovals.delete(approvalId)) {
                        reject(new Error("approval aborted"))
                      }
                    },
                    { once: true }
                  )
                  void writeEvent(
                    call,
                    {
                      schemaVersion: RUN_EVENT_SCHEMA_VERSION,
                      runId: input.runId,
                      runtimeSeq: "0",
                      toolApprovalRequest: {
                        approvalId,
                        toolCallId: req.toolCallId,
                        toolName: req.toolName,
                        argsJson: req.argsJson,
                      },
                    },
                    signal
                  ).catch((err: unknown) => {
                    if (pendingApprovals.delete(approvalId)) {
                      reject(
                        err instanceof Error
                          ? err
                          : new Error("write approval request failed")
                      )
                    }
                  })
                })
            }
            if (
              input.workspace &&
              !planMode &&
              !input.workspace.sandboxBaseUrl
            ) {
              const wsId = input.workspace.workspaceId
              const rootKey = input.workspace.rootKey
              input.workspace.acquireSandbox = (acqSignal) =>
                new Promise((resolve, reject) => {
                  if (signal.aborted || acqSignal?.aborted) {
                    reject(new Error("sandbox acquire aborted"))
                    return
                  }
                  const requestId = crypto.randomUUID()
                  pendingLeases.set(requestId, { resolve, reject })
                  acqSignal?.addEventListener(
                    "abort",
                    () => {
                      if (pendingLeases.delete(requestId)) {
                        reject(new Error("sandbox acquire aborted"))
                      }
                    },
                    { once: true }
                  )
                  // 控制帧 runtimeSeq="0"，不占用有序业务事件序号
                  void writeEvent(
                    call,
                    {
                      schemaVersion: RUN_EVENT_SCHEMA_VERSION,
                      runId: input.runId,
                      runtimeSeq: "0",
                      sandboxLeaseRequest: {
                        requestId,
                        workspaceId: wsId,
                        rootKey,
                      },
                    },
                    signal
                  ).catch((err: unknown) => {
                    if (pendingLeases.delete(requestId)) {
                      reject(
                        err instanceof Error
                          ? err
                          : new Error("write lease request failed")
                      )
                    }
                  })
                })
            }
            return input
          })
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
          .finally(() => {
            rejectAllPending(new Error("run stream closed"))
            cleanup()
          })
      })
    },

    cancel: ((call, callback) => {
      if (!call.request.runId) {
        callback(streamError(new RunError(RUN_ERROR_KIND.INVALID)))
        return
      }
      callback(null, { accepted: runtime.cancelRun(call.request.runId) })
    }) satisfies RunRuntimeHandlers["CancelRun"],
  }
  return {
    ExecuteRun: (call) => handlers.execute(call, false),
    ExecutePlan: (call) => handlers.execute(call, true),
    CancelRun: handlers.cancel,
  }
}
