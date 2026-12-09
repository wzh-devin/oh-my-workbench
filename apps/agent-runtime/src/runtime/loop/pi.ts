import {
  streamSimple,
  type Api,
  type AssistantMessage,
  type ImageContent,
  type Model,
} from "@mariozechner/pi-ai"
import { parseConnection, validObject } from "../../providers/connection.ts"
import { CODEX_PROTOCOL } from "../../providers/codex.ts"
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
import {
  buildPiContext,
  ContextTooLargeError,
  estimateTokens,
} from "../context.ts"
import {
  appendApprovedPlanSteps,
  buildSystemPrompt,
} from "../../prompt/templates.ts"
import { Agent, type ThinkingLevel } from "@mariozechner/pi-agent-core"
import {
  createWorkspaceTools,
  PLAN_TOOL_NAME,
  updatePlan,
  WORKSPACE_TOOL_NAME,
  WorkspaceStorageClient,
} from "@workbench/agent-tools"
import { createStreamIdleWatchdog } from "./stream-watchdog.ts"

const MAX_PROMPT_IMAGES = 8
const MAX_PROMPT_IMAGE_BYTES = 10 * 1024 * 1024

/** 按魔数识别常见图片 MIME，避免错误后缀导致多模态模型接口拒收。 */
function detectPromptImageMime(bytes: Uint8Array, path: string): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png"
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg"
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp"
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif"
  }
  const ext = path.toLowerCase().split(".").pop() ?? ""
  if (ext === "png") return "image/png"
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg"
  if (ext === "webp") return "image/webp"
  if (ext === "gif") return "image/gif"
  return null
}

/** 从英文附件上下文及历史中文格式中提取图片路径，保留文件名中的空格。 */
export function extractUploadedImagePaths(text: string): string[] {
  const paths = new Set<string>()
  for (const match of text.matchAll(
    /(?:Workspace path:|位于工作区路径)\s+(uploads\/[^。，,\r\n）)]+)/gi
  )) {
    const candidate = match[1].trim()
    if (/\.(png|jpe?g|webp|gif)$/i.test(candidate)) {
      paths.add(candidate)
    }
    if (paths.size >= MAX_PROMPT_IMAGES) break
  }
  return [...paths]
}

/** 从当前轮用户消息中提取已上传的工作区图片路径并加载为 Pi 原生 ImageContent（base64）直接发给多模态模型。 */
async function loadPromptImages(
  prompt: string,
  workspace: NonNullable<RunInput["workspace"]>,
  signal: AbortSignal
): Promise<ImageContent[]> {
  const paths = extractUploadedImagePaths(prompt)
  if (paths.length === 0) return []

  const storage = new WorkspaceStorageClient(workspace)
  const images: ImageContent[] = []
  for (const relPath of paths) {
    try {
      const { bytes } = await storage.readFileBytes(relPath, signal)
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_PROMPT_IMAGE_BYTES) {
        console.warn(
          "[agent-runtime] skip prompt image due to size:",
          relPath,
          bytes.byteLength
        )
        continue
      }
      const mimeType = detectPromptImageMime(bytes, relPath)
      if (!mimeType) {
        console.warn(
          "[agent-runtime] skip prompt image due to unknown mime:",
          relPath
        )
        continue
      }
      images.push({
        type: "image",
        data: Buffer.from(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength
        ).toString("base64"),
        mimeType,
      })
    } catch (error) {
      console.warn(
        "[agent-runtime] failed to load prompt image:",
        relPath,
        error instanceof Error ? error.message : String(error)
      )
    }
  }
  return images
}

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

  const defaults =
    config.defaults &&
    typeof config.defaults === "object" &&
    !Array.isArray(config.defaults)
      ? (config.defaults as Record<string, unknown>)
      : {}
  const rawEffort =
    typeof defaults.reasoningEffort === "string"
      ? defaults.reasoningEffort
      : undefined
  const thinkingLevel: ThinkingLevel | undefined =
    rawEffort === "off" ||
    rawEffort === "minimal" ||
    rawEffort === "low" ||
    rawEffort === "medium" ||
    rawEffort === "high" ||
    rawEffort === "xhigh"
      ? rawEffort
      : undefined

  const capabilities =
    config.capabilities &&
    typeof config.capabilities === "object" &&
    !Array.isArray(config.capabilities)
      ? (config.capabilities as Record<string, unknown>)
      : {}
  const reasoningEnabled =
    capabilities.reasoning === true ||
    protocol === CODEX_PROTOCOL ||
    (thinkingLevel !== undefined && thinkingLevel !== "off") ||
    options.reasoning !== undefined ||
    options.reasoning_effort !== undefined ||
    options.thinking !== undefined ||
    options.thinkingConfig !== undefined

  const supportsXhigh =
    protocol === CODEX_PROTOCOL ||
    thinkingLevel === "xhigh" ||
    (Array.isArray(capabilities.reasoningEfforts) &&
      capabilities.reasoningEfforts.includes("xhigh"))

  const modalities =
    config.modalities &&
    typeof config.modalities === "object" &&
    !Array.isArray(config.modalities)
      ? (config.modalities as Record<string, unknown>)
      : {}
  // 优先采用已通过「图片识别」能力测试的事实；未显式禁用视觉的模型保持默认放行原生多模态图片输入。
  const visionVerified = snapshot.checks.includes("vision")
  const explicitlyNoImage =
    !visionVerified &&
    (capabilities.vision === false ||
      capabilities.image === false ||
      (Array.isArray(modalities.input) &&
        modalities.input.length > 0 &&
        !modalities.input.includes("image")))
  const supportsImage = visionVerified || !explicitlyNoImage

  // 显式构造 Model 对象，不读取 Pi 底层自带的模型目录。
  const model: Model<Api> = {
    id: snapshot.modelId,
    name: snapshot.modelId,
    api: adapter.piApi,
    provider: protocol === CODEX_PROTOCOL ? "openai-codex" : "workbench",
    baseUrl,
    reasoning: reasoningEnabled,
    ...(supportsXhigh ? { thinkingLevelMap: { xhigh: "xhigh" } } : {}),
    input: supportsImage ? ["text", "image"] : ["text"],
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
  return {
    model,
    connection,
    headers,
    onPayload,
    thinkingLevel,
    supportsImage,
    visionVerified,
  }
}

/** 使用 Pi Agent 执行单次对话循环，将流式增量与用量映射为标准 RunPayload。 */
export const executePiLoop: RunLoopExecutor = async (input, signal, emit) => {
  const {
    model,
    connection,
    headers,
    onPayload,
    thinkingLevel,
    supportsImage,
    visionVerified,
  } = resolvePiModel(input)
  const tools = input.workspace
    ? createWorkspaceTools(
        {
          ...input.workspace,
          sessionId: input.sessionId,
          runId: input.runId,
          runSignal: signal,
          // Workspace image tools are advertised only after this model passed its vision probe.
          supportsImages: visionVerified,
        },
        input.planMode
      )
    : []
  const approvedSteps = input.planMode ? [] : (input.planSteps ?? [])
  if (approvedSteps.length > 0) {
    tools.push(
      updatePlan(approvedSteps, async ({ step, status }) => {
        await emit({
          type: RUN_EVENT_TYPE.PLAN_STEP,
          step,
          status,
        })
      })
    )
  }
  const systemPrompt = buildSystemPrompt({
    planMode: input.planMode,
    hasPlanProgressTool: approvedSteps.length > 0,
  })
  // 系统提示与工具定义每次请求都会发送，先从窗口中扣除，剩余预算再分给历史轮次。
  const reservedTokens =
    estimateTokens(systemPrompt) +
    tools.reduce(
      (sum, tool) =>
        sum +
        estimateTokens(
          tool.name + tool.description + JSON.stringify(tool.parameters)
        ),
      0
    )
  let context: ReturnType<typeof buildPiContext>
  try {
    context = buildPiContext(input, model, reservedTokens)
  } catch (error) {
    if (error instanceof ContextTooLargeError) {
      return {
        status: RUN_RESULT_STATUS.FAILED,
        code: RUN_FAILURE_CODE.CONTEXT_TOO_LARGE,
        message: "输入超出模型上下文窗口",
      }
    }
    throw error
  }
  const { messages, prompt, stats } = context
  if (stats.briefTurns > 0 || stats.omittedTurns > 0) {
    console.info("[agent-runtime] context trimmed to fit model window", {
      modelId: model.id,
      contextWindow: model.contextWindow,
      ...stats,
    })
  }
  if (supportsImage && input.workspace) {
    for (const msg of messages) {
      if (msg.role === "user" && typeof msg.content === "string") {
        const histImages = await loadPromptImages(
          msg.content,
          input.workspace,
          signal
        )
        if (histImages.length > 0) {
          msg.content = [{ type: "text", text: msg.content }, ...histImages]
        }
      }
    }
  }
  let final: AssistantMessage | undefined
  let streamTimedOut = false
  const canWriteFile = tools.some(
    (tool) => tool.name === WORKSPACE_TOOL_NAME.WRITE_FILE
  )
  const preparingWrites = new Set<string>()

  const agent = new Agent({
    initialState: {
      model,
      messages,
      tools,
      systemPrompt,
      ...(thinkingLevel ? { thinkingLevel } : {}),
    },
    sessionId: input.sessionId,
    // 禁用底层自动重试，防止可能已触达供应商的请求重复计费；流式请求改用空闲超时看门狗，避免正常长生成被总时长误杀。
    streamFn: (selected, context, options) => {
      streamTimedOut = false
      const watchdog = createStreamIdleWatchdog(
        connection.timeoutMs,
        [signal, ...(options?.signal ? [options.signal] : [])],
        () => {
          streamTimedOut = true
        }
      )
      try {
        return watchdog.wrap(
          streamSimple(selected, context, {
            ...options,
            apiKey:
              connection.apiKey ??
              (model.api === "openai-completions" ? "ollama" : undefined),
            headers,
            timeoutMs: connection.timeoutMs,
            maxRetries: 0,
            signal: watchdog.signal,
            ...(model.api === CODEX_PROTOCOL ? { transport: "sse" } : {}),
            onPayload,
          })
        )
      } catch (error) {
        watchdog.close()
        throw error
      }
    },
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
      if (
        canWriteFile &&
        (update.type === "toolcall_start" || update.type === "toolcall_delta")
      ) {
        const call = update.partial.content[update.contentIndex]
        if (
          call?.type === "toolCall" &&
          call.id &&
          call.name === WORKSPACE_TOOL_NAME.WRITE_FILE &&
          !preparingWrites.has(call.id)
        ) {
          preparingWrites.add(call.id)
          await emit({
            type: RUN_EVENT_TYPE.TOOL_START,
            toolCallId: call.id,
            toolName: call.name,
            argsJson: "",
            preparing: true,
          })
        }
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
          contextWindow: model.contextWindow,
        },
      })
    }
    if ("toolName" in event && event.toolName === PLAN_TOOL_NAME.UPDATE_PLAN)
      return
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
        // Persist terminal text for the UI; Pi receives the bounded job receipt and replay cursor.
        output:
          event.toolName === WORKSPACE_TOOL_NAME.RUN_COMMAND &&
          typeof event.result?.details?.displayOutput === "string"
            ? event.result.details.displayOutput
            : textParts,
        isError: Boolean(event.isError),
      })
    }
  })

  // 将 engine 下发的统一取消信号联动到 Pi Agent 实例。
  const abort = () => agent.abort()
  signal.addEventListener("abort", abort, { once: true })

  try {
    signal.throwIfAborted()
    const matchedImagePaths = extractUploadedImagePaths(prompt)
    const promptImages =
      supportsImage && input.workspace && matchedImagePaths.length > 0
        ? await loadPromptImages(prompt, input.workspace, signal)
        : []
    if (matchedImagePaths.length > 0) {
      console.info("[agent-runtime] multimodal prompt images", {
        modelId: model.id,
        api: model.api,
        supportsImage,
        hasWorkspace: Boolean(input.workspace),
        matchedImagePaths,
        loadedCount: promptImages.length,
      })
    }
    await agent.prompt(
      appendApprovedPlanSteps(prompt, approvedSteps),
      promptImages.length > 0 ? promptImages : undefined
    )

    if (signal.aborted) {
      return { status: RUN_RESULT_STATUS.CANCELLED }
    }
    if (streamTimedOut) {
      return {
        status: RUN_RESULT_STATUS.FAILED,
        code: RUN_FAILURE_CODE.TIMEOUT,
        message: "模型响应超时",
      }
    }
    if (
      !final ||
      final.stopReason === "error" ||
      final.stopReason === "aborted"
    ) {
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
