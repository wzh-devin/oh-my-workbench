import crypto from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import {
  completeSimple,
  isContextOverflow,
  streamSimple,
  Type,
  type Api,
  type AssistantMessage,
  type ImageContent,
  type Model,
} from "@mariozechner/pi-ai"
import { parseConnection, validObject } from "../../providers/connection.ts"
import { CODEX_PROTOCOL } from "../../providers/codex.ts"
import { resolveParameters } from "../../providers/protocol-utils.ts"
import { getProviderAdapter } from "../../providers/registry.ts"
import {
  RUN_CONTEXT_PART_TYPE,
  RUN_CONTEXT_ROLE,
  RUN_CONTEXT_STATUS,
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
  summaryMessages,
} from "../context.ts"
import {
  compactionWindow,
  ContextCompactor,
  summaryMaxTokens,
} from "../compaction.ts"
import {
  appendApprovedPlanSteps,
  COMPACTION_PROMPT,
  composeSystemPrompt,
  summaryBlock,
} from "../../prompt/index.ts"
import {
  Agent,
  type AgentMessage,
  type ThinkingLevel,
} from "@mariozechner/pi-agent-core"
import { APP_FAILURE, APP_RECEIPT_STATUS } from "@workbench/agent-tools/enums"
import {
  APP_TOOL,
  createAppTools,
  createMcpTools,
  createSkillTools,
  createWorkspaceTools,
  MCP_TOOL,
  SKILL_TOOL,
  PLAN_TOOL_NAME,
  updatePlan,
  WORKSPACE_TOOL_NAME,
  WorkspaceStorageClient,
} from "@workbench/agent-tools"
import {
  generationAttrs,
  sanitizeTraceMessages,
  traceToolArguments,
  serializeTraceTools,
  SPAN_STATUS,
  TOOL_OUTCOME,
  TRACE_LANE,
  TRACE_LEVEL,
  TRACE_SPAN_KIND,
  TRACE_SPAN_PHASE,
  truncateTraceText,
  type TraceSpanFrame,
} from "../observability.ts"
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
  const options = resolveParameters(config, adapter.parameterMap)
  adapter.normalizeOptions?.(options)

  const limits =
    config.limits &&
    typeof config.limits === "object" &&
    !Array.isArray(config.limits)
      ? (config.limits as Record<string, unknown>)
      : {}
  const defaults =
    config.defaults &&
    typeof config.defaults === "object" &&
    !Array.isArray(config.defaults)
      ? (config.defaults as Record<string, unknown>)
      : {}
  // Go ValidateModel guarantees positive integers. Probes cap output at 1024; real runs use the configured limit.
  const outputLimit = defaults.maxOutputTokens ?? limits.output
  // Anthropic Messages requires max_tokens. Without a configured limit, use Pi's own 32000 ceiling; other protocols omit it.
  const maxTokens =
    typeof outputLimit === "number"
      ? outputLimit
      : adapter.piApi === "anthropic-messages"
        ? 32_000
        : 0
  // An undeclared window is unknown (0). Never trim history or report usage against a guessed window.
  const contextWindow = typeof limits.context === "number" ? limits.context : 0

  const baseUrl = adapter.resolvePiBaseUrl
    ? adapter.resolvePiBaseUrl(connection.baseUrl)
    : connection.baseUrl.href.replace(/\/$/, "")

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
  // 旧模型没有显式配置时，保留原先对原生图片输入、工作区图片工具和应用工具的不同默认值。
  const vision =
    typeof capabilities.vision === "boolean" ? capabilities.vision : undefined
  const imageTools = vision ?? snapshot.checks.includes("vision")
  const supportsImage =
    vision ??
    (imageTools ||
      (capabilities.image !== false &&
        (!Array.isArray(modalities.input) ||
          !modalities.input.length ||
          modalities.input.includes("image"))))
  const supportsTools =
    typeof capabilities.tools === "boolean"
      ? capabilities.tools
      : snapshot.checks.includes("tools")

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
    maxTokens,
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
    imageTools,
    supportsTools,
    workspaceTools: capabilities.tools !== false,
    streaming: capabilities.streaming !== false,
  }
}

/** 使用本轮应用目录、平台查询工具和会话权限执行 Pi 对话循环，输出标准 RunPayload。 */
export const executePiLoop: RunLoopExecutor = async (input, signal, emit) => {
  const {
    model,
    connection,
    headers,
    onPayload,
    thinkingLevel,
    supportsImage,
    imageTools,
    supportsTools,
    workspaceTools,
    streaming,
  } = resolvePiModel(input)
  const tools =
    input.workspace && workspaceTools
      ? createWorkspaceTools(
          {
            ...input.workspace,
            sessionId: input.sessionId,
            runId: input.runId,
            runSignal: signal,
            supportsImages: imageTools,
          },
          input.planMode
        )
      : []
  // Keep the two business tool schemas stable. Platform reads are bound separately for this run.
  const apps = supportsTools ? createAppTools(input.apps) : undefined
  // Skills and MCP servers have their own tools; each is offered only when something is installed or granted.
  const skills =
    supportsTools && input.skills ? createSkillTools(input.skills) : undefined
  const mcp = supportsTools && input.mcp ? createMcpTools(input.mcp) : undefined
  const approvedSteps = input.planMode ? [] : (input.planSteps ?? [])
  const workspaceNames = new Set(tools.map((tool) => tool.name))
  let awaitingPublication = input.awaitAppPublication
  // Platform tools are independent of workspace discovery. Plans can only inspect.
  for (const [name, label, platform] of [
    [APP_TOOL.INSPECT, "查询应用运行信息", input.appInspection],
    [
      APP_TOOL.CREATE,
      "创建应用",
      input.planMode || !workspaceNames.size ? undefined : input.appCreation,
    ],
    [
      APP_TOOL.PUBLISH,
      "发布工作区应用",
      input.planMode || !workspaceNames.size ? undefined : input.appPublication,
    ],
    [
      APP_TOOL.MANAGE,
      "管理应用",
      input.planMode ? undefined : input.appManagement,
    ],
    [WORKSPACE_TOOL_NAME.LOAD_SANDBOX, "查看沙箱环境", input.sandboxInventory],
  ] as const) {
    if (!supportsTools || !platform) continue
    tools.push({
      name,
      label,
      description: platform.description,
      parameters: JSON.parse(platform.parametersJson),
      executionMode: "sequential",
      /** Return platform data to the model and only a short receipt to the timeline. */
      async execute(id, args, signal) {
        const { modelData, receipt } = await platform.invoke(
          id,
          platform.appMode,
          JSON.stringify(args),
          signal
        )
        // Scaffolding opens workspace tools. Only a committed publication grants app management.
        if (name === APP_TOOL.CREATE) workspaceReady = true
        if (name === APP_TOOL.PUBLISH) awaitingPublication = false
        return {
          content: [{ type: "text", text: modelData }],
          details: { displayOutput: receipt },
        }
      },
    })
  }
  if (workspaceTools && approvedSteps.length > 0) {
    tools.push(
      updatePlan(approvedSteps, async ({ step, status }) => {
        // update_plan has no tool span of its own, so each reported step hangs under the model turn that reported it.
        emitTrace({
          spanId: crypto.randomUUID(),
          parentSpanId: lastLlmSpanId,
          phase: TRACE_SPAN_PHASE.END,
          turnIndex: modelRequestIndex,
          lane: TRACE_LANE.CONTROL,
          kind: TRACE_SPAN_KIND.PLAN_STEP,
          name: `计划步骤 ${step}`,
          status: SPAN_STATUS.OK,
          startedAtUnixMs: Date.now(),
          endedAtUnixMs: Date.now(),
          summary: `${approvedSteps[step - 1] ?? `步骤 ${step}`} → ${status}`,
          attrs: {
            step,
            stepStatus: status,
            stepText: approvedSteps[step - 1],
            totalSteps: approvedSteps.length,
            level: TRACE_LEVEL.DEFAULT,
          },
        })
        await emit({
          type: RUN_EVENT_TYPE.PLAN_STEP,
          step,
          status,
        })
      })
    )
  }
  const promptModes = {
    appTools: Boolean(
      apps || input.appCreation || input.appPublication || input.appInspection
    ),
    appDirectory: input.appDirectory,
    planMode: Boolean(input.planMode),
    hasPlanProgressTool: workspaceTools && approvedSteps.length > 0,
    skills: skills
      ? (input.skills?.skills ?? []).map((skill) => ({
          id: skill.skillId,
          name: skill.name,
          description: skill.description,
        }))
      : [],
    mcpMode: mcp?.mode,
    mcpServers: mcp?.servers ?? [],
  }
  // The full prompt this run can reach, used for the token reserve and the agent's initial state.
  const systemPrompt = composeSystemPrompt({
    ...promptModes,
    workspaceReady: workspaceNames.size > 0,
  })
  // App definitions are tool results, so reserve only the interfaces in the provider prefix.
  let reservedTokens = estimateTokens(systemPrompt)
  const appInterfaces = [
    ...(apps ? [apps.load, apps.call] : []),
    ...(skills ? [skills.load] : []),
    ...(mcp?.tools ?? []),
  ]
  for (const tool of [...tools, ...appInterfaces]) {
    reservedTokens += estimateTokens(
      tool.name + tool.description + JSON.stringify(tool.parameters)
    )
  }

  // Requests for the conversation and for its compaction summaries share one connection setup.
  const requestOptions = {
    apiKey:
      connection.apiKey ??
      (model.api === "openai-completions" ? "ollama" : undefined),
    headers,
    timeoutMs: connection.timeoutMs,
    maxRetries: 0,
    ...(model.api === CODEX_PROTOCOL ? { transport: "sse" as const } : {}),
    onPayload,
  }
  /** 每次模型调用的用量都计入本次 Run，窗口按压缩窗口上报，界面占用率与压缩阈值同源。 */
  const emitUsage = (message: AssistantMessage) =>
    emit({
      type: RUN_EVENT_TYPE.USAGE,
      usage: {
        inputTokens: message.usage.input,
        outputTokens: message.usage.output,
        cacheReadTokens: message.usage.cacheRead,
        cacheWriteTokens: message.usage.cacheWrite,
        contextWindow: compactionWindow(model),
      },
    })
  const emitTrace = (span: TraceSpanFrame) => {
    try {
      input.emitTraceSpan?.(span)
    } catch {
      // Trace 采集不得干扰正常执行。
    }
  }
  const traceBeginMs = Date.now()

  /**
   * 正在进行的一次压缩。摘要请求首次发生时才发出该 compaction Span 的 start 帧，
   * 让摘要 generation 能以它为父节点；只遮蔽、不摘要时在结束时一次性发出 end 帧。
   */
  let compaction:
    | {
        spanId: string
        startedAtUnixMs: number
        turnIndex: number
        opened: boolean
      }
    | undefined
  /** 打开一次压缩作用域；之后的摘要请求挂到这个 compaction Span 下。 */
  const beginCompaction = (turnIndex: number) => {
    compaction = {
      spanId: crypto.randomUUID(),
      startedAtUnixMs: Date.now(),
      turnIndex,
      opened: false,
    }
  }
  /**
   * 结束当前压缩作用域：压缩器给出报告时记录触发原因与前后 token；
   * 只发起了摘要却没有改动上下文时以告警结束，便于看到失败的摘要请求属于哪次压缩。
   */
  const endCompaction = (
    names: { mask: string; summary: string },
    attrs: Record<string, unknown>,
    payload?: Record<string, unknown>
  ) => {
    const scope = compaction
    compaction = undefined
    const report = compactor.report
    compactor.report = undefined
    if (!scope || (!report && !scope.opened)) return
    const summarized = report ? report.trigger !== "mask" : false
    emitTrace({
      spanId: scope.spanId,
      phase: TRACE_SPAN_PHASE.END,
      turnIndex: scope.turnIndex,
      lane: TRACE_LANE.INPUT,
      kind: TRACE_SPAN_KIND.COMPACTION,
      name: summarized || !report ? names.summary : names.mask,
      status: SPAN_STATUS.OK,
      startedAtUnixMs: scope.startedAtUnixMs,
      endedAtUnixMs: Date.now(),
      summary: report
        ? `约 ${report.beforeTokens} → ${report.afterTokens} tokens`
        : "摘要请求失败，本次未压缩",
      attrs: {
        ...attrs,
        ...(report
          ? {
              trigger: report.trigger,
              window: report.window,
              thresholdTokens: report.thresholdTokens,
              beforeTokens: report.beforeTokens,
              afterTokens: report.afterTokens,
              savedTokens: Math.max(
                0,
                report.beforeTokens - report.afterTokens
              ),
              level: TRACE_LEVEL.DEFAULT,
            }
          : {
              level: TRACE_LEVEL.WARNING,
              statusMessage: "摘要请求失败，本次未压缩，下一次请求会再次尝试",
            }),
      },
      payload,
    })
  }

  /** 用当前模型把较早的对话写成交接摘要；供应商失败时返回 undefined，本次不建立摘要检查点。 */
  const summarize = async (transcript: string, summarySignal: AbortSignal) => {
    const summarySpanId = crypto.randomUUID()
    const summaryStartMs = Date.now()
    if (compaction && !compaction.opened) {
      compaction.opened = true
      emitTrace({
        spanId: compaction.spanId,
        phase: TRACE_SPAN_PHASE.START,
        turnIndex: compaction.turnIndex,
        lane: TRACE_LANE.INPUT,
        kind: TRACE_SPAN_KIND.COMPACTION,
        name: "上下文摘要压缩",
        status: SPAN_STATUS.RUNNING,
        startedAtUnixMs: compaction.startedAtUnixMs,
        attrs: { level: TRACE_LEVEL.DEFAULT },
      })
    }
    const summaryParentId = compaction?.spanId
    emitTrace({
      spanId: summarySpanId,
      parentSpanId: summaryParentId,
      phase: TRACE_SPAN_PHASE.START,
      turnIndex: 0,
      lane: TRACE_LANE.MODEL,
      kind: TRACE_SPAN_KIND.LLM_CALL,
      name: `摘要模型调用 (${model.id})`,
      status: SPAN_STATUS.RUNNING,
      startedAtUnixMs: summaryStartMs,
      attrs: { purpose: "summary", modelId: model.id, protocol: model.api },
    })
    const reply = await completeSimple(
      model,
      {
        systemPrompt: COMPACTION_PROMPT,
        messages: [
          { role: "user", content: transcript, timestamp: Date.now() },
        ],
      },
      {
        ...requestOptions,
        signal: summarySignal,
        maxTokens: summaryMaxTokens(model),
      }
    )
    await emitUsage(reply)
    const text = reply.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim()
    const summaryFailed =
      reply.stopReason === "error" || reply.stopReason === "aborted" || !text
    emitTrace({
      spanId: summarySpanId,
      parentSpanId: summaryParentId,
      phase: TRACE_SPAN_PHASE.END,
      turnIndex: 0,
      lane: TRACE_LANE.MODEL,
      kind: TRACE_SPAN_KIND.LLM_CALL,
      name: `摘要模型调用 (${model.id})`,
      status: summaryFailed ? SPAN_STATUS.ERROR : SPAN_STATUS.OK,
      startedAtUnixMs: summaryStartMs,
      endedAtUnixMs: Date.now(),
      summary: summaryFailed
        ? reply.errorMessage || "摘要生成失败"
        : `生成 ${text.length} 字符交接摘要`,
      attrs: {
        ...generationAttrs(
          reply,
          compactionWindow(model),
          Date.now() - summaryStartMs
        ),
        // An empty summary is a failure here even when the provider reported a normal stop.
        ...(summaryFailed
          ? {
              level: TRACE_LEVEL.ERROR,
              statusMessage: reply.errorMessage || "摘要生成失败",
            }
          : {}),
        purpose: "summary",
      },
      systemPrompt: COMPACTION_PROMPT,
      payload: {
        messages: [{ role: "user", content: truncateTraceText(transcript) }],
        assistantText: truncateTraceText(text),
      },
    })
    if (summaryFailed) {
      console.warn("[agent-runtime] context summary failed", {
        modelId: model.id,
        stopReason: reply.stopReason,
        error: reply.errorMessage,
      })
      return undefined
    }
    return text
  }
  /** 摘要轮固定预加载会话引用过的全部应用与技能：它们首次被提及的消息可能已被摘要替代。 */
  const decorateSummary = (summary: string) =>
    [
      summaryBlock(summary),
      ...(apps && input.apps
        ? input.apps.manifests.flatMap(
            (manifest) => apps.preload(manifest.appId) ?? []
          )
        : []),
      ...(skills?.referenced.flatMap((id) => skills.preload(id) ?? []) ?? []),
    ].join("\n")

  const current = input.context.at(-1)
  const compactor = new ContextCompactor({
    model,
    reservedTokens,
    checkpoint: input.checkpoint ?? { summarySeq: 0, summary: "", maskSeq: 0 },
    history: input.context.slice(0, -1),
    prompt: current?.parts.map((part) => part.text).join("\n") ?? "",
    lastContextTokens: input.lastContextTokens ?? 0,
    historyTruncated: input.historyTruncated ?? false,
    summarize,
    save: input.saveCheckpoint,
    renderSummary: (summary) =>
      summaryMessages(decorateSummary(summary), model),
  })
  const prevCheckpoint = {
    maskSeq: input.checkpoint?.maskSeq ?? 0,
    summarySeq: input.checkpoint?.summarySeq ?? 0,
  }
  beginCompaction(0)
  try {
    await compactor.prepare(signal)
  } catch (error) {
    if (error instanceof ContextTooLargeError) {
      endCompaction(
        { mask: "历史工具输出遮蔽", summary: "上下文摘要压缩" },
        { mode: "prepare", phase: "prepare" }
      )
      return {
        status: RUN_RESULT_STATUS.FAILED,
        code: RUN_FAILURE_CODE.CONTEXT_TOO_LARGE,
        message: "输入超出模型上下文窗口",
      }
    }
    throw error
  }
  const summaryChanged =
    compactor.checkpoint.summarySeq !== prevCheckpoint.summarySeq
  endCompaction(
    { mask: "历史工具输出遮蔽", summary: "上下文摘要压缩" },
    {
      mode: summaryChanged ? "summary" : "mask",
      phase: "prepare",
      historyTruncated: Boolean(input.historyTruncated),
      lastContextTokens: input.lastContextTokens ?? 0,
      prevMaskSeq: prevCheckpoint.maskSeq,
      nextMaskSeq: compactor.checkpoint.maskSeq,
      prevSummarySeq: prevCheckpoint.summarySeq,
      nextSummarySeq: compactor.checkpoint.summarySeq,
    },
    summaryChanged && compactor.checkpoint.summary
      ? { summary: truncateTraceText(compactor.checkpoint.summary) }
      : undefined
  )
  // Everything below renders only the history after the checkpoint, exactly as the next run will.
  input = {
    ...input,
    checkpoint: compactor.checkpoint,
    context: current ? [...compactor.history, current] : compactor.history,
  }
  const summaryText = compactor.checkpoint.summary
    ? decorateSummary(compactor.checkpoint.summary)
    : undefined
  if (apps) {
    // Restore load results and read-only hints in the transcript. Leave stored receipts and SSE untouched.
    // One chronological pass also preloads each app or skill at its first visible mention, before any later load
    // restores it.
    const mentioned = new Set<string>(
      summaryText
        ? [
            ...(input.apps?.manifests.map((manifest) => manifest.appId) ?? []),
            ...(skills?.referenced ?? []),
          ]
        : []
    )
    input = {
      ...input,
      context: input.context.map((message) => {
        if (message.role !== RUN_CONTEXT_ROLE.ASSISTANT) {
          const parts = message.parts.map((part) => {
            if (!part.appId || mentioned.has(part.appId)) return part
            mentioned.add(part.appId)
            const block = skills?.has(part.appId)
              ? skills.preload(part.appId)
              : apps.preload(part.appId, message === current)
            return block ? { ...part, text: `${part.text}\n${block}` } : part
          })
          return { ...message, parts }
        }
        const parts = message.parts.map((part) => {
          // A blocked call can disclose a schema but is never replayed as a successful execution.
          if (part.toolName === APP_TOOL.CALL && part.isError && part.output) {
            const hint = apps.restore(part.output, true)
            return hint ? { ...part, output: hint.output } : part
          }
          const completed =
            !part.isError &&
            part.toolStatus === RUN_CONTEXT_STATUS.COMPLETED &&
            part.output
          // A loaded skill keeps its instructions on later turns; one no longer installed drops its output.
          if (part.toolName === SKILL_TOOL.LOAD && completed)
            return { ...part, output: skills?.restore(part.output!) }
          // Search results keep the schemas of tools still granted.
          if (part.toolName === MCP_TOOL.SEARCH && completed)
            return { ...part, output: mcp?.restore(part.output!) }
          if (
            part.toolName !== APP_TOOL.LOAD ||
            part.isError ||
            part.toolStatus !== RUN_CONTEXT_STATUS.COMPLETED ||
            !part.output
          )
            return part
          const restored = apps.restore(part.output)
          return {
            ...part,
            argsJson: restored?.argsJson,
            output: restored?.output,
          }
        })
        return { ...message, parts }
      }),
    }
    // An earlier mention keeps its stable prefix. Append any still-missing attachment schemas here.
    const attachments = apps.attachmentActions()
    const last = input.context.at(-1)
    if (attachments && last?.role === RUN_CONTEXT_ROLE.USER) {
      input = {
        ...input,
        context: [
          ...input.context.slice(0, -1),
          {
            ...last,
            parts: [
              ...last.parts,
              { type: RUN_CONTEXT_PART_TYPE.TEXT, text: attachments },
            ],
          },
        ],
      }
    }
  }
  // Workspace discovery is independent of @mentions. Keep existing project threads and plans ready.
  let workspaceReady =
    !supportsTools ||
    input.planMode ||
    approvedSteps.length > 0 ||
    input.context.some((message) =>
      message.parts.some(
        (part) =>
          part.toolName &&
          (part.toolName === WORKSPACE_TOOL_NAME.DISCOVER ||
            workspaceNames.has(part.toolName))
      )
    )
  if (workspaceNames.size && !workspaceReady) {
    tools.unshift({
      name: WORKSPACE_TOOL_NAME.DISCOVER,
      label: WORKSPACE_TOOL_NAME.DISCOVER,
      description:
        "Make project file, code editing and command tools available on the next turn. No app data access.",
      parameters: Type.Object({}, { additionalProperties: false }),
      executionMode: "sequential",
      /** 仅影响下一次模型请求，不启动沙箱。 */
      async execute() {
        workspaceReady = true
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                availableNext: [...workspaceNames],
              }),
            },
          ],
          details: {},
        }
      },
    })
  }
  if (apps) tools.unshift(...appInterfaces)
  let offered = new Set<string>()
  const { messages, prompt } = buildPiContext(input, model, summaryText)
  // Pi wraps a new prompt in a content array. Keep that representation when replaying it on later turns.
  for (const msg of messages) {
    if (msg.role !== RUN_CONTEXT_ROLE.USER || typeof msg.content !== "string")
      continue
    const histImages =
      supportsImage && input.workspace
        ? await loadPromptImages(msg.content, input.workspace, signal)
        : []
    msg.content = [{ type: "text", text: msg.content }, ...histImages]
  }
  compactor.begin(messages)
  emitTrace({
    spanId: crypto.randomUUID(),
    phase: TRACE_SPAN_PHASE.END,
    turnIndex: 0,
    lane: TRACE_LANE.INPUT,
    kind: TRACE_SPAN_KIND.CONTEXT_ASSEMBLE,
    name: "上下文与提示词组装",
    status: SPAN_STATUS.OK,
    startedAtUnixMs: traceBeginMs,
    endedAtUnixMs: Date.now(),
    summary: `历史 ${messages.length} 条 · 工具 ${tools.length} 个 · 模型 ${model.id}`,
    attrs: {
      modelId: model.id,
      protocol: model.api,
      historyCount: messages.length,
      toolCount: tools.length,
      planMode: Boolean(input.planMode),
      hasWorkspace: Boolean(input.workspace),
      promptVersion: input.promptVersion,
      thinkingLevel: thinkingLevel ?? "off",
      contextWindow: compactionWindow(model),
      checkpointMaskSeq: compactor.checkpoint.maskSeq,
      checkpointSummarySeq: compactor.checkpoint.summarySeq,
      lastContextTokens: input.lastContextTokens ?? 0,
      historyTruncated: Boolean(input.historyTruncated),
      estimatedPromptTokens:
        estimateTokens(systemPrompt) + estimateTokens(prompt),
    },
    systemPrompt,
    toolSchemas: serializeTraceTools(tools),
    payload: {
      promptPreview: truncateTraceText(prompt, 8192),
      messages: sanitizeTraceMessages(messages),
    },
  })
  let final: AssistantMessage | undefined
  let streamTimedOut = false
  let activeLlmSpan:
    | {
        spanId: string
        turnIndex: number
        startedAtUnixMs: number
        firstTokenAtUnixMs: number
        systemPrompt: string
        toolSchemas: unknown[]
        messages: unknown[]
      }
    | undefined
  let lastLlmSpanId: string | undefined
  const activeToolSpans = new Map<
    string,
    {
      spanId: string
      startedAtUnixMs: number
      turnIndex: number
      toolName: string
      category: string
      argsJson: string
      argsStreamMs?: number
    }
  >()
  const canWriteFile = tools.some(
    (tool) => tool.name === WORKSPACE_TOOL_NAME.WRITE_FILE
  )
  /** write_file 参数开始流式生成的时间；工具 Span 记录参数生成耗时。 */
  const preparingWrites = new Map<string, number>()
  // Compare attempts only in memory. Persist the earlier call ID, never the business arguments.
  const appCalls = new Map<
    string,
    { name: string; mode: string; input: unknown }
  >()
  const blocked = new Map<string, { id: string; input: unknown }>()
  let modelRequestIndex = 0
  /** beforeToolCall 拦截的调用：Pi 仍以失败结果结束它们，Trace 记为 blocked 而不是工具错误。 */
  const blockedToolCalls = new Set<string>()

  const agent = new Agent({
    initialState: {
      model,
      messages,
      tools,
      systemPrompt,
      ...(thinkingLevel ? { thinkingLevel } : {}),
    },
    sessionId: input.sessionId,
    /** 每次模型请求前按检查点与真实用量压缩上下文；Pi 保留未压缩的完整记录。 */
    transformContext: async (piMessages, transformSignal) => {
      beginCompaction(modelRequestIndex + 1)
      const transformed = await compactor.transform(
        piMessages,
        transformSignal ?? signal
      )
      endCompaction(
        { mask: "Run 内工具输出遮蔽", summary: "Run 内摘要压缩" },
        {
          mode: "in_run",
          phase: "in_run",
          beforeCount: piMessages.length,
          afterCount: transformed.length,
        }
      )
      return transformed
    },
    /** Pi 在整个循环内保存全部工具，只允许调用本次模型实际收到的定义。 */
    beforeToolCall: async ({ toolCall }) => {
      if (!offered.has(toolCall.name)) {
        blockedToolCalls.add(toolCall.id)
        return {
          block: true,
          reason: "Load this tool first and use it in the next response.",
        }
      }
      return undefined
    },
    /** 过滤工具后发起模型请求，禁用底层自动重试并监控空闲超时。 */
    streamFn: (selected, context, options) => {
      modelRequestIndex++
      apps?.beginRequest()
      const visible = context.tools?.filter(({ name }) => {
        if (
          awaitingPublication &&
          (name === APP_TOOL.INSPECT || name === APP_TOOL.MANAGE)
        )
          return false
        if (name === WORKSPACE_TOOL_NAME.DISCOVER) return !workspaceReady
        return !workspaceNames.has(name) || workspaceReady
      })
      // Snapshot before the request so a second call in one response cannot guess a just-loaded tool.
      offered = new Set(visible?.map((tool) => tool.name))
      // Switch to the project guide with the tools, so the next run starts with exactly the same prefix.
      const turnSystemPrompt = composeSystemPrompt({
        ...promptModes,
        workspaceReady: workspaceReady && workspaceNames.size > 0,
      })
      context = {
        ...context,
        tools: visible,
        systemPrompt: turnSystemPrompt,
      }
      const llmSpanId = crypto.randomUUID()
      const llmStartedAt = Date.now()
      const turnToolSchemas = serializeTraceTools(visible)
      const turnMessages = sanitizeTraceMessages(
        context.messages as readonly AgentMessage[]
      )
      activeLlmSpan = {
        spanId: llmSpanId,
        turnIndex: modelRequestIndex,
        startedAtUnixMs: llmStartedAt,
        firstTokenAtUnixMs: 0,
        systemPrompt: turnSystemPrompt,
        toolSchemas: turnToolSchemas,
        messages: turnMessages,
      }
      lastLlmSpanId = llmSpanId
      emitTrace({
        spanId: llmSpanId,
        phase: TRACE_SPAN_PHASE.START,
        turnIndex: modelRequestIndex,
        lane: TRACE_LANE.MODEL,
        kind: TRACE_SPAN_KIND.LLM_CALL,
        name: input.planMode
          ? `Plan Turn #${modelRequestIndex}`
          : `LLM Turn #${modelRequestIndex}`,
        status: SPAN_STATUS.RUNNING,
        startedAtUnixMs: llmStartedAt,
        summary: `${model.id} · ${turnMessages.length} 条消息 · ${turnToolSchemas.length} 个工具`,
        attrs: {
          purpose: input.planMode ? "plan" : "turn",
          turnIndex: modelRequestIndex,
          modelId: model.id,
          protocol: model.api,
          messageCount: turnMessages.length,
          toolCount: turnToolSchemas.length,
        },
      })
      streamTimedOut = false
      const watchdog = createStreamIdleWatchdog(
        connection.timeoutMs,
        [signal, ...(options?.signal ? [options.signal] : [])],
        () => {
          streamTimedOut = true
          const at = Date.now()
          emitTrace({
            spanId: crypto.randomUUID(),
            parentSpanId: llmSpanId,
            phase: TRACE_SPAN_PHASE.END,
            turnIndex: modelRequestIndex,
            lane: TRACE_LANE.MODEL,
            kind: TRACE_SPAN_KIND.EVENT,
            name: "模型流空闲超时",
            status: SPAN_STATUS.OK,
            startedAtUnixMs: at,
            endedAtUnixMs: at,
            summary: `${connection.timeoutMs}ms 内没有收到新的流式数据`,
            attrs: {
              event: "model.idle_timeout",
              level: TRACE_LEVEL.ERROR,
              statusMessage: "模型响应超时",
              timeoutMs: connection.timeoutMs,
            },
          })
        }
      )
      try {
        return watchdog.wrap(
          streamSimple(selected, context, {
            ...options,
            ...requestOptions,
            signal: watchdog.signal,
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
      if (
        activeLlmSpan &&
        activeLlmSpan.firstTokenAtUnixMs === 0 &&
        (update.type === "text_delta" ||
          update.type === "thinking_delta" ||
          update.type === "toolcall_start" ||
          update.type === "toolcall_delta")
      ) {
        activeLlmSpan.firstTokenAtUnixMs = Date.now()
      }
      if (streaming && update.type === "text_delta" && update.delta) {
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
          preparingWrites.set(call.id, Date.now())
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
      // 上游仍按协议消费事件，关闭流式输出时每段文本仅在消息完成后发送一次。
      if (!streaming) {
        for (const [partIndex, block] of final.content.entries()) {
          if (block.type === "text" && block.text) {
            await emit({
              type: RUN_EVENT_TYPE.TEXT_DELTA,
              partIndex,
              text: block.text,
            })
          }
        }
      }
      compactor.observe(final)
      if (activeLlmSpan) {
        const llm = activeLlmSpan
        activeLlmSpan = undefined
        const endedAt = Date.now()
        const ttftMs =
          llm.firstTokenAtUnixMs > 0
            ? Math.max(0, llm.firstTokenAtUnixMs - llm.startedAtUnixMs)
            : 0
        const thinkingText = final.content
          .flatMap((block) =>
            block.type === "thinking" && typeof block.thinking === "string"
              ? [block.thinking]
              : []
          )
          .join("\n")
        const assistantText = final.content
          .flatMap((block) =>
            block.type === "text" && typeof block.text === "string"
              ? [block.text]
              : []
          )
          .join("")
        const toolCalls = final.content
          .filter((block) => block.type === "toolCall")
          .map((block) => ({
            id: block.id,
            name: block.name,
            arguments: traceToolArguments(block.name, block.arguments),
          }))
        const status =
          final.stopReason === "error"
            ? SPAN_STATUS.ERROR
            : final.stopReason === "aborted"
              ? SPAN_STATUS.CANCELLED
              : SPAN_STATUS.OK
        emitTrace({
          spanId: llm.spanId,
          phase: TRACE_SPAN_PHASE.END,
          turnIndex: llm.turnIndex,
          lane: TRACE_LANE.MODEL,
          kind: TRACE_SPAN_KIND.LLM_CALL,
          name: input.planMode
            ? `Plan Turn #${llm.turnIndex}`
            : `LLM Turn #${llm.turnIndex}`,
          status,
          startedAtUnixMs: llm.startedAtUnixMs,
          endedAtUnixMs: endedAt,
          ttftMs,
          summary:
            status === SPAN_STATUS.ERROR
              ? final.errorMessage || "模型调用失败"
              : `${model.id} · ${final.usage.output} out · ${toolCalls.length ? `${toolCalls.length} tools` : final.stopReason}`,
          attrs: {
            ...generationAttrs(
              final,
              compactionWindow(model),
              endedAt - llm.startedAtUnixMs
            ),
            purpose: input.planMode ? "plan" : "turn",
            turnIndex: llm.turnIndex,
            messageCount: llm.messages.length,
            toolCount: llm.toolSchemas.length,
            modelParameters: {
              thinkingLevel: thinkingLevel ?? "off",
              maxTokens: model.maxTokens,
              contextWindow: model.contextWindow,
              reasoning: model.reasoning,
            },
            hasThinking: thinkingText.length > 0,
            toolCallCount: toolCalls.length,
            toolNames: toolCalls.map((call) => call.name),
          },
          systemPrompt: llm.systemPrompt,
          toolSchemas: llm.toolSchemas,
          payload: {
            messages: llm.messages,
            thinkingText: thinkingText ? truncateTraceText(thinkingText) : "",
            assistantText: assistantText
              ? truncateTraceText(assistantText)
              : "",
            toolCalls,
          },
        })
      }
      await emit({ type: RUN_EVENT_TYPE.MESSAGE_END })
      await emitUsage(final)
    }
    if ("toolName" in event && event.toolName === PLAN_TOOL_NAME.UPDATE_PLAN)
      return
    const appTool =
      "toolName" in event &&
      (event.toolName === APP_TOOL.LOAD ||
        event.toolName === APP_TOOL.CALL ||
        event.toolName.startsWith(APP_TOOL.PREFIX))
    const skillTool = "toolName" in event && event.toolName === SKILL_TOOL.LOAD
    const mcpTool =
      "toolName" in event &&
      (event.toolName === MCP_TOOL.SEARCH ||
        event.toolName === MCP_TOOL.CALL ||
        event.toolName.startsWith(MCP_TOOL.PREFIX))
    // App, skill and MCP calls store receipts and failure categories, never business arguments or results.
    const actionTool = appTool || skillTool || mcpTool
    if (event.type === "tool_execution_start") {
      // Pi publishes start before validation. Only known identifiers may enter SSE, never raw business arguments.
      let toolName = event.toolName
      let argsJson: string
      if (
        toolName === APP_TOOL.INSPECT ||
        toolName === APP_TOOL.MANAGE ||
        toolName === APP_TOOL.CREATE ||
        toolName === APP_TOOL.PUBLISH
      ) {
        argsJson = JSON.stringify(traceToolArguments(toolName, event.args))
      } else if (toolName === APP_TOOL.LOAD) {
        argsJson = JSON.stringify({
          appMode: APP_TOOL.LOAD_MODE,
          ...apps?.loadArgs(event.args),
        })
      } else if (skillTool) {
        argsJson = JSON.stringify(skills?.loadArgs(event.args) ?? {})
      } else if (mcpTool) {
        argsJson = JSON.stringify(mcp?.callArgs(toolName, event.args) ?? {})
      } else if (toolName === APP_TOOL.CALL) {
        const mode = event.args?.appMode
        const action = apps?.catalog.get(mode)
        if (action) {
          // A known mode can be named in the timeline without granting permission to run it.
          const args = event.args.arguments
          const previous = blocked.get(mode)
          const ready = apps?.disclosed.has(mode)
          if (ready) toolName = action.definition.name
          const retryOf =
            ready && previous && isDeepStrictEqual(previous.input, args)
              ? previous.id
              : undefined
          appCalls.set(event.toolCallId, { name: toolName, mode, input: args })
          argsJson = JSON.stringify({ appMode: mode, retryOf })
        } else {
          argsJson = "{}"
        }
      } else {
        argsJson = actionTool ? "{}" : JSON.stringify(event.args ?? {})
      }
      const category =
        appTool ||
        event.toolName === APP_TOOL.INSPECT ||
        event.toolName === APP_TOOL.CREATE ||
        event.toolName === APP_TOOL.PUBLISH ||
        event.toolName === APP_TOOL.MANAGE
          ? "app"
          : skillTool
            ? "skill"
            : mcpTool
              ? "mcp"
              : event.toolName === WORKSPACE_TOOL_NAME.RUN_COMMAND ||
                  event.toolName === WORKSPACE_TOOL_NAME.LOAD_SANDBOX
                ? "sandbox"
                : workspaceNames.has(event.toolName) ||
                    event.toolName === WORKSPACE_TOOL_NAME.DISCOVER
                  ? "workspace"
                  : "tool"
      const toolSpanId = `tool:${event.toolCallId}`
      const toolStartedAt = Date.now()
      const argsStartedAt = preparingWrites.get(event.toolCallId)
      activeToolSpans.set(event.toolCallId, {
        spanId: toolSpanId,
        startedAtUnixMs: toolStartedAt,
        turnIndex: modelRequestIndex,
        toolName,
        category,
        argsJson,
        ...(argsStartedAt
          ? { argsStreamMs: toolStartedAt - argsStartedAt }
          : {}),
      })
      emitTrace({
        spanId: toolSpanId,
        parentSpanId: lastLlmSpanId,
        phase: TRACE_SPAN_PHASE.START,
        turnIndex: modelRequestIndex,
        lane: TRACE_LANE.TOOL,
        kind: TRACE_SPAN_KIND.TOOL_CALL,
        name: toolName,
        status: SPAN_STATUS.RUNNING,
        startedAtUnixMs: toolStartedAt,
        summary: `${category} · ${toolName}`,
        attrs: {
          toolCallId: event.toolCallId,
          toolName,
          category,
          phase: "executing",
          ...(argsStartedAt
            ? { argsStreamMs: toolStartedAt - argsStartedAt }
            : {}),
        },
      })
      await emit({
        type: RUN_EVENT_TYPE.TOOL_START,
        toolCallId: event.toolCallId,
        toolName,
        argsJson,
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
      const call = appCalls.get(event.toolCallId)
      appCalls.delete(event.toolCallId)
      const reason = !event.isError
        ? undefined
        : appTool
          ? apps?.failureReason(event.toolCallId)
          : skillTool
            ? skills?.failureReason(event.toolCallId)
            : mcpTool
              ? mcp?.failureReason(event.toolCallId)
              : undefined
      if (call) {
        if (reason === APP_FAILURE.NOT_LOADED) {
          blocked.set(call.mode, { id: event.toolCallId, input: call.input })
        } else {
          // A different operation or a real execution failure must not be hidden by a later success.
          blocked.delete(call.mode)
        }
      }
      const textParts = Array.isArray(event.result?.content)
        ? event.result.content
            .filter(
              (p: { type?: string; text?: string }) =>
                p.type === "text" && typeof p.text === "string"
            )
            .map((p: { text: string }) => p.text)
            .join("")
        : ""
      const toolOutputText = actionTool
        ? event.isError
          ? JSON.stringify({
              status: APP_RECEIPT_STATUS.FAILED,
              reason,
              modelRequestIndex,
              hint: apps?.hints.get(event.toolCallId),
            })
          : (event.result?.details?.receipt ?? "")
        : (event.toolName === APP_TOOL.INSPECT ||
              event.toolName === APP_TOOL.CREATE ||
              event.toolName === APP_TOOL.PUBLISH ||
              event.toolName === APP_TOOL.MANAGE ||
              event.toolName === WORKSPACE_TOOL_NAME.RUN_COMMAND ||
              event.toolName === WORKSPACE_TOOL_NAME.LOAD_SANDBOX) &&
            typeof event.result?.details?.displayOutput === "string"
          ? event.result.details.displayOutput
          : textParts
      const trackedTool = activeToolSpans.get(event.toolCallId)
      activeToolSpans.delete(event.toolCallId)
      if (trackedTool) {
        const blockedCall = blockedToolCalls.delete(event.toolCallId)
        const outcome = blockedCall
          ? TOOL_OUTCOME.BLOCKED
          : event.isError
            ? TOOL_OUTCOME.TOOL_ERROR
            : TOOL_OUTCOME.SUCCESS
        const statusMessage = blockedCall
          ? "工具未在本轮提供给模型，已拦截"
          : event.isError
            ? reason || textParts.slice(0, 500) || "工具执行失败"
            : undefined
        emitTrace({
          spanId: trackedTool.spanId,
          parentSpanId: lastLlmSpanId,
          phase: TRACE_SPAN_PHASE.END,
          turnIndex: trackedTool.turnIndex,
          lane: TRACE_LANE.TOOL,
          kind: TRACE_SPAN_KIND.TOOL_CALL,
          name: call?.name ?? trackedTool.toolName,
          // Go may still rewrite a tool_error to rejected when it recorded an approval denial for this call.
          status:
            outcome === TOOL_OUTCOME.TOOL_ERROR
              ? SPAN_STATUS.ERROR
              : SPAN_STATUS.OK,
          startedAtUnixMs: trackedTool.startedAtUnixMs,
          endedAtUnixMs: Date.now(),
          summary:
            statusMessage ??
            `${trackedTool.category} · ${toolOutputText.length} 字符`,
          attrs: {
            toolCallId: event.toolCallId,
            toolName: call?.name ?? trackedTool.toolName,
            category: trackedTool.category,
            isError: Boolean(event.isError),
            reason,
            outcome,
            level:
              outcome === TOOL_OUTCOME.TOOL_ERROR
                ? TRACE_LEVEL.ERROR
                : outcome === TOOL_OUTCOME.BLOCKED
                  ? TRACE_LEVEL.WARNING
                  : TRACE_LEVEL.DEFAULT,
            statusMessage,
            argsBytes: trackedTool.argsJson.length,
            outputBytes: toolOutputText.length,
            ...(trackedTool.argsStreamMs !== undefined
              ? { argsStreamMs: trackedTool.argsStreamMs }
              : {}),
          },
          payload: {
            argsJson: truncateTraceText(trackedTool.argsJson, 32 * 1024),
            output: truncateTraceText(toolOutputText, 64 * 1024),
            isError: Boolean(event.isError),
            reason,
          },
        })
      }
      await emit({
        type: RUN_EVENT_TYPE.TOOL_END,
        toolCallId: event.toolCallId,
        toolName: call?.name ?? event.toolName,
        // Persist terminal text for the UI; Pi receives the bounded job receipt and replay cursor.
        // Keep diagnostics independent of the model-facing error, which may contain a schema or input.
        output: toolOutputText,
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
    // The provider rejected the request as too large: compact once, drop the failed reply and continue from there.
    if (
      final?.stopReason === "error" &&
      isContextOverflow(final, model.contextWindow || undefined) &&
      agent.state.messages.at(-1)?.role === RUN_CONTEXT_ROLE.ASSISTANT &&
      !signal.aborted
    ) {
      beginCompaction(modelRequestIndex)
      const recovered = await compactor.recover(agent.state.messages, signal)
      endCompaction(
        { mask: "超窗兜底压缩", summary: "超窗兜底压缩" },
        {
          mode: "overflow",
          phase: "overflow",
          providerError: final.errorMessage,
        }
      )
      if (recovered) {
        // Pi runs with maxRetries 0, so this is the only request the runtime repeats; record it as an event.
        emitTrace({
          spanId: crypto.randomUUID(),
          parentSpanId: lastLlmSpanId,
          phase: TRACE_SPAN_PHASE.END,
          turnIndex: modelRequestIndex,
          lane: TRACE_LANE.MODEL,
          kind: TRACE_SPAN_KIND.EVENT,
          name: "超窗后重试模型请求",
          status: SPAN_STATUS.OK,
          startedAtUnixMs: Date.now(),
          endedAtUnixMs: Date.now(),
          summary: "供应商返回上下文超窗，压缩后重新请求",
          attrs: {
            event: "model.retry",
            reason: "context_overflow",
            level: TRACE_LEVEL.WARNING,
            statusMessage: final.errorMessage || "供应商返回上下文超窗",
          },
        })
        agent.state.messages = agent.state.messages.slice(0, -1)
        final = undefined
        await agent.continue()
      }
    }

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
      final?.stopReason === "error" &&
      isContextOverflow(final, model.contextWindow || undefined)
    ) {
      return {
        status: RUN_RESULT_STATUS.FAILED,
        code: RUN_FAILURE_CODE.CONTEXT_TOO_LARGE,
        message: "上下文超出模型窗口",
      }
    }
    if (
      !final ||
      final.stopReason === "error" ||
      final.stopReason === "aborted"
    ) {
      // The user sees a fixed message; keep the provider's reason in the runtime log for diagnosis.
      console.warn("[agent-runtime] model call failed", {
        modelId: model.id,
        api: model.api,
        stopReason: final?.stopReason,
        error: final?.errorMessage,
      })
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
    // Pi emits no end event for a request or tool that a cancel, timeout or thrown error cut short.
    // Close those spans here, while the stream is still open, so the trace records why they stopped.
    const endedAt = Date.now()
    const status = signal.aborted ? SPAN_STATUS.CANCELLED : SPAN_STATUS.ERROR
    const reason = signal.aborted
      ? "Run 已取消"
      : streamTimedOut
        ? "模型响应超时"
        : "Run 结束时仍未完成"
    const level = signal.aborted ? TRACE_LEVEL.DEFAULT : TRACE_LEVEL.ERROR
    if (activeLlmSpan) {
      emitTrace({
        spanId: activeLlmSpan.spanId,
        phase: TRACE_SPAN_PHASE.END,
        turnIndex: activeLlmSpan.turnIndex,
        lane: TRACE_LANE.MODEL,
        kind: TRACE_SPAN_KIND.LLM_CALL,
        name: input.planMode
          ? `Plan Turn #${activeLlmSpan.turnIndex}`
          : `LLM Turn #${activeLlmSpan.turnIndex}`,
        status,
        startedAtUnixMs: activeLlmSpan.startedAtUnixMs,
        endedAtUnixMs: endedAt,
        summary: reason,
        attrs: {
          finalizedBy: "runtime",
          reason,
          level,
          statusMessage: reason,
        },
      })
      activeLlmSpan = undefined
    }
    for (const [toolCallId, tool] of activeToolSpans) {
      emitTrace({
        spanId: tool.spanId,
        phase: TRACE_SPAN_PHASE.END,
        turnIndex: tool.turnIndex,
        lane: TRACE_LANE.TOOL,
        kind: TRACE_SPAN_KIND.TOOL_CALL,
        name: tool.toolName,
        status,
        startedAtUnixMs: tool.startedAtUnixMs,
        endedAtUnixMs: endedAt,
        summary: reason,
        attrs: {
          toolCallId,
          toolName: tool.toolName,
          category: tool.category,
          finalizedBy: "runtime",
          reason,
          outcome: signal.aborted
            ? TOOL_OUTCOME.CANCELLED
            : TOOL_OUTCOME.INTERRUPTED,
          level,
          statusMessage: reason,
        },
      })
    }
    activeToolSpans.clear()
    unsubscribe()
    signal.removeEventListener("abort", abort)
  }
}
