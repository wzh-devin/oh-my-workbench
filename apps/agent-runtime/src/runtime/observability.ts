import type { AgentMessage } from "@mariozechner/pi-agent-core"
import type { AssistantMessage, Tool } from "@mariozechner/pi-ai"
import { APP_TOOL } from "@workbench/agent-tools/enums"
import { estimateTokens } from "./context.ts"

/** Trace / Span 状态枚举；interrupted 只由 Go 在 Run 终结或遗留恢复时收敛写入。 */
export const SPAN_STATUS = {
  RUNNING: "running",
  OK: "ok",
  ERROR: "error",
  CANCELLED: "cancelled",
  INTERRUPTED: "interrupted",
} as const

export type SpanStatus = (typeof SPAN_STATUS)[keyof typeof SPAN_STATUS]

/** Trace 泳道分类枚举。 */
export const TRACE_LANE = {
  INPUT: "input",
  MODEL: "model",
  TOOL: "tool",
  CONTROL: "control",
} as const

export type TraceLane = (typeof TRACE_LANE)[keyof typeof TRACE_LANE]

/** Trace 节点类型枚举。 */
export const TRACE_SPAN_KIND = {
  CONTEXT_ASSEMBLE: "context.assemble",
  COMPACTION: "compaction",
  LLM_CALL: "llm.call",
  TOOL_CALL: "tool.call",
  TOOL_APPROVAL: "tool.approval",
  PLAN_STEP: "plan.step",
  /** Run 根节点，由 Go 在 Run 开始与终结时写入。 */
  RUN: "run",
  /** 零时长事件，如模型流空闲超时。 */
  EVENT: "event",
} as const

export type TraceSpanKind =
  (typeof TRACE_SPAN_KIND)[keyof typeof TRACE_SPAN_KIND]

/** Span 严重级别枚举，对齐 Langfuse observation level；缺省视为 default。 */
export const TRACE_LEVEL = {
  DEBUG: "debug",
  DEFAULT: "default",
  WARNING: "warning",
  ERROR: "error",
} as const

export type TraceLevel = (typeof TRACE_LEVEL)[keyof typeof TRACE_LEVEL]

/** 工具调用结局枚举：拦截与拒绝属于正常控制流，不计入工具错误率。 */
export const TOOL_OUTCOME = {
  SUCCESS: "success",
  TOOL_ERROR: "tool_error",
  BLOCKED: "blocked",
  REJECTED: "rejected",
  PLAN_MODE_DENIED: "plan_mode_denied",
  CANCELLED: "cancelled",
  INTERRUPTED: "interrupted",
} as const

export type ToolOutcome = (typeof TOOL_OUTCOME)[keyof typeof TOOL_OUTCOME]

/** Trace 控制帧阶段枚举。 */
export const TRACE_SPAN_PHASE = {
  START: "start",
  UPDATE: "update",
  END: "end",
} as const

export type TraceSpanPhase =
  (typeof TRACE_SPAN_PHASE)[keyof typeof TRACE_SPAN_PHASE]

/** 通过 gRPC 控制帧旁路上报给 Go 的结构化 Trace 节点。 */
export type TraceSpanFrame = {
  spanId: string
  parentSpanId?: string
  phase: TraceSpanPhase
  turnIndex: number
  lane: TraceLane
  kind: TraceSpanKind
  name: string
  status: SpanStatus
  startedAtUnixMs: number
  endedAtUnixMs?: number
  ttftMs?: number
  summary?: string
  attrs?: Record<string, unknown>
  payload?: Record<string, unknown>
  systemPrompt?: string
  toolSchemas?: unknown[]
}

export interface RunSpan {
  startChild(name: string, attrs?: Record<string, unknown>): RunSpan
  end(status?: SpanStatus, attrs?: Record<string, unknown>): void
}

export interface RunTracer {
  startTrace(runId: string, attrs?: Record<string, unknown>): RunSpan
}

const noopSpan: RunSpan = {
  startChild: () => noopSpan,
  end: () => {},
}

export const noopTracer: RunTracer = {
  startTrace: () => noopSpan,
}

const MAX_TRACE_TEXT_CHARS = 64 * 1024

/** 截断过长文本片段，保留首尾上下文供排查使用。 */
export function truncateTraceText(
  text: string,
  limit = MAX_TRACE_TEXT_CHARS
): string {
  if (text.length <= limit) return text
  const head = Math.floor(limit * 0.7)
  const tail = limit - head
  return `${text.slice(0, head)}\n... [truncated ${text.length - limit} chars] ...\n${text.slice(-tail)}`
}

/** Keep log search terms and configuration values out of tool events and model traces. */
export function traceToolArguments(
  name: string,
  args: Record<string, unknown>
) {
  if (name === APP_TOOL.PUBLISH) return { appId: args?.appId }
  if (name === APP_TOOL.CREATE)
    return { template: args?.template, slug: args?.slug }
  if (name === APP_TOOL.MANAGE)
    return { appId: args?.appId, operation: args?.operation }
  if (name !== APP_TOOL.INSPECT) return args
  return { appId: args?.appId, section: args?.section }
}

/** Keep image metadata and inspection receipts in traces, excluding image bodies and diagnostic records. */
export function sanitizeTraceMessages(
  messages: readonly AgentMessage[]
): unknown[] {
  return messages.map((msg) => {
    if (!msg || typeof msg !== "object") return msg
    const role = "role" in msg ? msg.role : "unknown"
    const rawContent = "content" in msg ? msg.content : undefined
    let content: unknown
    if (
      "toolName" in msg &&
      (msg.toolName === APP_TOOL.INSPECT ||
        msg.toolName === APP_TOOL.CREATE ||
        msg.toolName === APP_TOOL.PUBLISH)
    ) {
      // Subsequent model calls see the diagnostic body, but their traces must keep the same receipt as the tool span.
      const details = "details" in msg ? msg.details : undefined
      content =
        details && typeof details === "object" && "displayOutput" in details
          ? details.displayOutput
          : "[inspection result omitted]"
    } else if (typeof rawContent === "string") {
      content = truncateTraceText(rawContent)
    } else if (Array.isArray(rawContent)) {
      content = rawContent.map((part) => {
        if (!part || typeof part !== "object") return part
        if (
          part.type === "toolCall" &&
          (part.name === APP_TOOL.INSPECT ||
            part.name === APP_TOOL.MANAGE ||
            part.name === APP_TOOL.CREATE ||
            part.name === APP_TOOL.PUBLISH)
        ) {
          return {
            type: part.type,
            id: part.id,
            name: part.name,
            arguments: traceToolArguments(part.name, part.arguments),
          }
        }
        if (part.type === "image") {
          const dataLen = typeof part.data === "string" ? part.data.length : 0
          return {
            type: "image",
            mimeType: "mimeType" in part ? part.mimeType : "unknown",
            base64Length: dataLen,
          }
        }
        if (part.type === "text" && typeof part.text === "string") {
          return { type: "text", text: truncateTraceText(part.text) }
        }
        if (part.type === "thinking" && typeof part.thinking === "string") {
          return {
            type: "thinking",
            thinking: truncateTraceText(part.thinking),
          }
        }
        return part
      })
    } else {
      content = rawContent
    }
    const base: Record<string, unknown> = { role, content }
    if ("toolCallId" in msg && typeof msg.toolCallId === "string") {
      base.toolCallId = msg.toolCallId
    }
    if ("toolName" in msg && typeof msg.toolName === "string") {
      base.toolName = msg.toolName
    }
    if ("isError" in msg && typeof msg.isError === "boolean") {
      base.isError = msg.isError
    }
    return base
  })
}

/** 投影发给模型的工具定义列表，去掉执行函数等不可序列化字段。 */
export function serializeTraceTools(
  tools: readonly Tool[] | undefined
): unknown[] {
  if (!tools?.length) return []
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }))
}

/**
 * 把一次模型回复投影为 generation 属性（对齐 Langfuse usageDetails / costDetails / level）。
 * inputTokens 不含缓存读写，各桶互斥，与 Pi 用量一致；成本来自 Pi 模型目录单价，未配置单价时不写 cost。
 * Pi 不单独返回推理 token（已计入 outputTokens），reasoningTokensEstimated 按返回的思考文本估算，仅供参考。
 */
export function generationAttrs(
  reply: AssistantMessage,
  contextWindow: number,
  durationMs: number
): Record<string, unknown> {
  const { input, output, cacheRead, cacheWrite, cost } = reply.usage
  const promptTotal = input + cacheRead + cacheWrite
  const thinking = reply.content
    .flatMap((block) => (block.type === "thinking" ? [block.thinking] : []))
    .join("")
  return {
    provider: reply.provider,
    modelId: reply.model,
    responseModel: reply.responseModel,
    protocol: reply.api,
    finishReason: reply.stopReason,
    errorMessage: reply.errorMessage,
    level:
      reply.stopReason === "error"
        ? TRACE_LEVEL.ERROR
        : reply.stopReason === "length"
          ? TRACE_LEVEL.WARNING
          : TRACE_LEVEL.DEFAULT,
    statusMessage:
      reply.stopReason === "error"
        ? reply.errorMessage || "模型调用失败"
        : reply.stopReason === "length"
          ? "输出达到 maxTokens 上限被截断"
          : undefined,
    cacheHitRate:
      promptTotal > 0 ? Number((cacheRead / promptTotal).toFixed(4)) : 0,
    outputTokensPerSec:
      durationMs > 0 && output > 0
        ? Number(((output * 1000) / durationMs).toFixed(1))
        : undefined,
    usage: {
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
      totalTokens: promptTotal + output,
      contextTokens: promptTotal + output,
      contextWindow,
    },
    ...(thinking
      ? { reasoningTokensEstimated: Math.min(output, estimateTokens(thinking)) }
      : {}),
    ...(cost.total > 0
      ? {
          cost: {
            input: cost.input,
            output: cost.output,
            cacheRead: cost.cacheRead,
            cacheWrite: cost.cacheWrite,
            total: cost.total,
          },
        }
      : {}),
  }
}
