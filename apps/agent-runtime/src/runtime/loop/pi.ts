import {
  streamSimple,
  type Api,
  type AssistantMessage,
  type Model,
} from "@mariozechner/pi-ai"
import { parseConnection, validObject } from "../../providers/connection.ts"
import {
  resolveOutputLimit,
  resolveParameters,
} from "../../providers/protocol-utils.ts"
import { getProviderAdapter } from "../../providers/registry.ts"
import {
  RUN_EVENT_TYPE,
  RUN_FAILURE_CODE,
  RUN_RESULT_STATUS,
  type RunInput,
  type RunLoopExecutor,
} from "../types.ts"
import { buildPiContext } from "../context.ts"
import { Agent } from "@mariozechner/pi-agent-core"
import { createWorkspaceTools } from "@workbench/agent-tools"

/** 根据项目模型快照与协议策略构造 Pi 所需的 Model 描述、连接信息与请求体改写钩子。 */
function resolvePiModel(input: RunInput) {
  const snapshot = input.model
  const config = validObject(JSON.parse(snapshot.configJson.toString("utf-8")))
  const protocol = String(config.protocol ?? snapshot.provider.protocol)
  const adapter = getProviderAdapter(protocol)
  const connection = parseConnection(snapshot.provider)
  const limit = resolveOutputLimit({ config })
  const options = resolveParameters(config, adapter.parameterMap)
  adapter.normalizeOptions?.(options)

  const limits =
    config.limits &&
    typeof config.limits === "object" &&
    !Array.isArray(config.limits)
      ? (config.limits as Record<string, unknown>)
      : {}
  const contextWindow =
    typeof limits.context === "number" && Number.isSafeInteger(limits.context)
      ? Math.max(limits.context, limit + 1)
      : Math.max(32_768, limit + 1)

  const baseUrl = adapter.resolvePiBaseUrl
    ? adapter.resolvePiBaseUrl(connection.baseUrl)
    : connection.baseUrl.href.replace(/\/$/, "")

  // 显式构造 Model 对象，不读取 Pi 底层自带的模型目录。
  const model: Model<Api> = {
    id: snapshot.modelId,
    name: snapshot.modelId,
    api: adapter.piApi,
    provider: "workbench",
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens: limit,
  }
  const headers = Object.fromEntries(connection.headers)

  // 将协议归一化后的参数注入最终请求体（如 Gemini 写入 generationConfig，Ollama 写入 options）。
  const onPayload = (payload: unknown) => {
    const body = validObject(payload)
    return adapter.applyPayloadOptions
      ? adapter.applyPayloadOptions(body, options)
      : { ...body, ...options }
  }
  return { model, connection, headers, onPayload }
}

/** 使用 Pi Agent 执行单次对话循环，将流式增量与用量映射为标准 RunPayload。 */
export const executePiLoop: RunLoopExecutor = async (input, signal, emit) => {
  const { model, connection, headers, onPayload } = resolvePiModel(input)
  const { messages, prompt } = buildPiContext(input, model)
  const tools = input.workspace ? createWorkspaceTools(input.workspace) : []
  const systemPrompt =
    tools.length > 0
      ? "你是个人工作台的助手。你可以使用工作区工具查看和修改文件，或在隔离沙箱中执行命令来验证改动。"
      : "你是个人工作台的助手，请直接回答用户的问题。"
  let final: AssistantMessage | undefined

  const agent = new Agent({
    initialState: {
      model,
      messages,
      tools,
      systemPrompt,
    },
    sessionId: input.sessionId,
    // 禁用底层自动重试，防止可能已触达供应商的请求重复计费。
    streamFn: (selected, context, options) =>
      streamSimple(selected, context, {
        ...options,
        apiKey:
          connection.apiKey ??
          (model.api === "openai-completions" ? "ollama" : undefined),
        headers,
        timeoutMs: connection.timeoutMs,
        maxRetries: 0,
        onPayload,
      }),
  })

  // 订阅 Pi 内部事件并转换为统一的 Runtime 增量与阶段载荷。
  const unsubscribe = agent.subscribe(async (event) => {
    if (event.type === "message_update" && event.message.role === "assistant") {
      const update = event.assistantMessageEvent
      if (update.type === "text_delta" && update.delta) {
        await emit({
          type: RUN_EVENT_TYPE.TEXT_DELTA,
          partIndex: update.contentIndex,
          text: update.delta,
        })
      }
    }
    if (event.type === "message_end" && event.message.role === "assistant") {
      final = event.message
      await emit({ type: RUN_EVENT_TYPE.MESSAGE_END })
      await emit({
        type: RUN_EVENT_TYPE.USAGE,
        usage: {
          inputTokens: final.usage.input,
          outputTokens: final.usage.output,
          cacheReadTokens: final.usage.cacheRead,
          cacheWriteTokens: final.usage.cacheWrite,
        },
      })
    }
    if (event.type === "tool_execution_start") {
      await emit({
        type: RUN_EVENT_TYPE.TOOL_START,
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        argsJson: JSON.stringify(event.args ?? {}),
      })
    }
    if (event.type === "tool_execution_update") {
      const chunk =
        typeof event.partialResult?.details?.chunk === "string"
          ? event.partialResult.details.chunk
          : ""
      if (chunk) {
        await emit({
          type: RUN_EVENT_TYPE.TOOL_UPDATE,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          chunk,
        })
      }
    }
    if (event.type === "tool_execution_end") {
      const textParts = Array.isArray(event.result?.content)
        ? event.result.content
            .filter(
              (p: { type?: string; text?: string }) =>
                p.type === "text" && typeof p.text === "string"
            )
            .map((p: { text: string }) => p.text)
            .join("")
        : ""
      await emit({
        type: RUN_EVENT_TYPE.TOOL_END,
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        output: textParts,
        isError: Boolean(event.isError),
      })
    }
  })

  // 将 engine 下发的统一取消信号联动到 Pi Agent 实例。
  const abort = () => agent.abort()
  signal.addEventListener("abort", abort, { once: true })

  try {
    signal.throwIfAborted()
    await agent.prompt(prompt)

    if (signal.aborted || final?.stopReason === "aborted") {
      return { status: RUN_RESULT_STATUS.CANCELLED }
    }
    if (!final || final.stopReason === "error") {
      return {
        status: RUN_RESULT_STATUS.FAILED,
        code: RUN_FAILURE_CODE.UPSTREAM_ERROR,
        message: "模型调用失败",
      }
    }
    return {
      status: RUN_RESULT_STATUS.COMPLETED,
      finishReason: final.stopReason,
    }
  } finally {
    unsubscribe()
    signal.removeEventListener("abort", abort)
  }
}
