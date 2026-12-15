import type { AgentMessage } from "@mariozechner/pi-agent-core"
import {
  APP_TOOL,
  MCP_TOOL,
  SKILL_TOOL,
  WORKSPACE_TOOL_NAME,
} from "@workbench/agent-tools/enums"
import type { Api, Model, Usage } from "@mariozechner/pi-ai"
import {
  RUN_CONTEXT_PART_TYPE,
  RUN_CONTEXT_ROLE,
  RUN_CONTEXT_STATUS,
  type RunContextMessage,
  type RunInput,
} from "./types.ts"
import {
  incompleteTurnNote,
  pastToolCallBlock,
} from "../prompt/blocks/history.ts"
import { SUMMARY_ACKNOWLEDGMENT } from "../prompt/blocks/summary.ts"

/** 历史助手消息的占位用量（仅用于满足 Pi 消息结构，不参与计费统计）。 */
const emptyUsage: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
  },
}

/** 每条消息在供应商协议中的固定开销估计（角色标记、分隔符）。 */
export const MESSAGE_OVERHEAD_TOKENS = 4

/** 当前输入本身超出可用上下文时抛出，由调用方转为 CONTEXT_TOO_LARGE 失败。 */
export class ContextTooLargeError extends Error {
  constructor() {
    super("context too large")
    this.name = "ContextTooLargeError"
  }
}

/**
 * 粗略估算文本 token 数：ASCII 约 4 字符一个 token，其余字符（如中日韩文字）按 1 字符一个 token。
 * 不依赖具体分词器、偏保守；只在没有供应商真实用量时使用。
 */
export function estimateTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const char of text) {
    if (char.charCodeAt(0) < 128) ascii++
    else other++
  }
  return Math.ceil(ascii / 4) + other
}

/** 取用户消息的纯文本；用户消息只含文本片段（附件已由 Go 转为文本），其他类型直接拒绝。 */
function userText(message: RunContextMessage): string {
  if (
    !message.parts.length ||
    message.parts.some((part) => part.type !== RUN_CONTEXT_PART_TYPE.TEXT)
  ) {
    throw new Error("unsupported context part")
  }
  return message.parts.map((part) => part.text).join("\n")
}

/** Render disclosed schemas once, at their original history position. */
function assistantText(message: RunContextMessage, masked: boolean): string {
  const blocks = message.parts.map((part) => {
    switch (part.type) {
      case RUN_CONTEXT_PART_TYPE.TEXT:
        return part.text
      case RUN_CONTEXT_PART_TYPE.TOOL_CALL:
        if (part.toolName === WORKSPACE_TOOL_NAME.DISCOVER) return ""
        if (
          (part.toolName === APP_TOOL.LOAD ||
            part.toolName === SKILL_TOOL.LOAD ||
            part.toolName === MCP_TOOL.SEARCH) &&
          (part.isError || !part.output)
        )
          return ""
        return pastToolCallBlock(part, masked)
      default:
        throw new Error("unsupported context part")
    }
  })
  if (message.status && message.status !== RUN_CONTEXT_STATUS.COMPLETED) {
    blocks.push(incompleteTurnNote(message.status))
  }
  return blocks.filter(Boolean).join("\n\n")
}

/** 一轮历史：用户输入及其后的助手回复（被停止或失败的轮次可能没有回复）；seq 为本轮最后一条消息的序号。 */
export type HistoryTurn = {
  seq: number
  user: string
  assistant: { full: string; masked: string } | null
}

/**
 * 将历史消息整理为轮次：合并连续同角色消息（失败轮次被跳过后可能出现），
 * 丢弃开头的助手消息（Go 截断历史时可能切在轮次中间）。
 */
export function groupTurns(history: RunContextMessage[]): HistoryTurn[] {
  const turns: HistoryTurn[] = []
  for (const message of history) {
    if (message.role === RUN_CONTEXT_ROLE.USER) {
      const text = userText(message)
      const last = turns.at(-1)
      if (last && !last.assistant) {
        last.user += `\n\n${text}`
        last.seq = message.seq
      } else turns.push({ seq: message.seq, user: text, assistant: null })
      continue
    }
    if (message.role !== RUN_CONTEXT_ROLE.ASSISTANT) {
      throw new Error("invalid context role")
    }
    const last = turns.at(-1)
    if (!last) continue
    const full = assistantText(message, false)
    const masked = assistantText(message, true)
    last.assistant = last.assistant
      ? {
          full: `${last.assistant.full}\n\n${full}`,
          masked: `${last.assistant.masked}\n\n${masked}`,
        }
      : { full, masked }
    last.seq = message.seq
  }
  return turns
}

/** 一轮在给定遮蔽状态下的文本，供摘要与估算使用。 */
export function turnText(turn: HistoryTurn, masked: boolean): string {
  const assistant = turn.assistant
    ? masked
      ? turn.assistant.masked
      : turn.assistant.full
    : ""
  return assistant ? `${turn.user}\n\n${assistant}` : turn.user
}

/** 估算一轮在给定遮蔽状态下的 token 开销。 */
export function turnTokens(turn: HistoryTurn, masked: boolean): number {
  return (
    estimateTokens(turnText(turn, masked)) +
    MESSAGE_OVERHEAD_TOKENS * (turn.assistant ? 2 : 1)
  )
}

/** 历史助手消息的 Pi 结构；历史内容统一渲染为文本，不回放供应商调用 ID。 */
function assistantMessage(text: string, model: Model<Api>): AgentMessage {
  return {
    role: RUN_CONTEXT_ROLE.ASSISTANT,
    content: [{ type: RUN_CONTEXT_PART_TYPE.TEXT, text }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: emptyUsage,
    stopReason: "stop",
    timestamp: 0,
  }
}

/** 摘要轮：摘要作为用户消息，固定确认语保证所有供应商都看到交替的用户与助手轮次。 */
export function summaryMessages(
  summary: string,
  model: Model<Api>
): AgentMessage[] {
  return [
    {
      role: RUN_CONTEXT_ROLE.USER,
      content: [{ type: RUN_CONTEXT_PART_TYPE.TEXT, text: summary }],
      timestamp: 0,
    },
    assistantMessage(SUMMARY_ACKNOWLEDGMENT, model),
  ]
}

/**
 * 将 Go 传入的有序上下文拆分为 Pi 历史消息与当前轮 prompt，并按压缩检查点渲染。
 * 约束：context 末尾必须对应本次请求的 userMessageId；context 只含 summarySeq 之后的消息。
 *
 * 渲染只取决于检查点与历史本身：摘要（如有）作为固定的首轮，seq ≤ maskSeq 的轮次省略工具输出，其余原样保留。
 * 检查点不变时，下一次 Run 的前缀与本次逐字节一致，供应商的前缀缓存得以命中。
 * summary 由调用方给出完整文本（含摘要外壳与应用预加载块）；摘要消息以内容数组给出，调用方不会从中提取图片。
 */
export function buildPiContext(
  input: RunInput,
  model: Model<Api>,
  summary?: string
): { messages: AgentMessage[]; prompt: string } {
  const current = input.context.at(-1)
  if (
    !current ||
    current.messageId !== input.userMessageId ||
    current.role !== RUN_CONTEXT_ROLE.USER
  ) {
    throw new Error("invalid run context")
  }
  const maskSeq = input.checkpoint?.maskSeq ?? 0
  const messages = summary ? summaryMessages(summary, model) : []
  for (const turn of groupTurns(input.context.slice(0, -1))) {
    messages.push({
      role: RUN_CONTEXT_ROLE.USER,
      content: turn.user,
      timestamp: 0,
    })
    if (turn.assistant) {
      const masked = maskSeq > 0 && turn.seq <= maskSeq
      messages.push(
        assistantMessage(
          masked ? turn.assistant.masked : turn.assistant.full,
          model
        )
      )
    }
  }
  return { messages, prompt: userText(current) }
}
