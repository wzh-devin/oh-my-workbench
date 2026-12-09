import type { AgentMessage } from "@mariozechner/pi-agent-core"
import type { Api, Model, Usage } from "@mariozechner/pi-ai"
import {
  RUN_CONTEXT_PART_TYPE,
  RUN_CONTEXT_ROLE,
  RUN_CONTEXT_STATUS,
  type RunContextMessage,
  type RunContextPart,
  type RunInput,
} from "./types.ts"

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
const MESSAGE_OVERHEAD_TOKENS = 4
/** 预留给估算误差的窗口比例；估算是启发式的，不同分词器差异可达数成。 */
const SAFETY_MARGIN_RATIO = 0.08

/** 当前输入本身超出可用上下文时抛出，由调用方转为 CONTEXT_TOO_LARGE 失败。 */
export class ContextTooLargeError extends Error {
  constructor() {
    super("context too large")
    this.name = "ContextTooLargeError"
  }
}

/**
 * 粗略估算文本 token 数：ASCII 约 4 字符一个 token，其余字符（如中日韩文字）按 1 字符一个 token。
 * 不依赖具体分词器，偏保守，配合安全余量使用。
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

/**
 * 渲染一次历史工具调用。full 保留输出摘录，brief 只保留名称、状态和参数。
 * 采用记录标签而非协议级 toolCall 重放：历史工具名可能已下线、跨供应商的调用 ID 与签名
 * 无法通用，Plan 模式也不提供写工具。系统提示说明这些记录不是调用格式。
 */
function renderToolCall(part: RunContextPart, brief: boolean): string {
  const status = part.isError ? "error" : part.toolStatus || "completed"
  const lines = [`<past_tool_call name="${part.toolName ?? ""}" status="${status}">`]
  if (part.argsJson) lines.push(`<args>${part.argsJson}</args>`)
  if (brief) {
    if (part.output) lines.push("<output omitted/>")
  } else if (part.output) {
    lines.push(`<output>\n${part.output}\n</output>`)
  }
  lines.push("</past_tool_call>")
  return lines.join("\n")
}

/** 按时间顺序渲染助手消息的正文与工具记录；未正常完成的轮次在末尾注明终态。 */
function assistantText(message: RunContextMessage, brief: boolean): string {
  const blocks = message.parts.map((part) => {
    switch (part.type) {
      case RUN_CONTEXT_PART_TYPE.TEXT:
        return part.text
      case RUN_CONTEXT_PART_TYPE.TOOL_CALL:
        return renderToolCall(part, brief)
      default:
        throw new Error("unsupported context part")
    }
  })
  if (message.status && message.status !== RUN_CONTEXT_STATUS.COMPLETED) {
    blocks.push(`[This turn ended before completion: ${message.status}.]`)
  }
  return blocks.filter(Boolean).join("\n\n")
}

/** 一轮历史：用户输入及其后的助手回复（被停止或失败的轮次可能没有回复）。 */
type Turn = { user: string; assistant: { full: string; brief: string } | null }

/**
 * 将历史消息整理为轮次：合并连续同角色消息（失败轮次被跳过后可能出现），
 * 丢弃开头的助手消息（Go 按字节裁剪可能切在轮次中间）。
 */
function groupTurns(history: RunContextMessage[]): Turn[] {
  const turns: Turn[] = []
  for (const message of history) {
    if (message.role === RUN_CONTEXT_ROLE.USER) {
      const text = userText(message)
      const last = turns.at(-1)
      if (last && !last.assistant) last.user += `\n\n${text}`
      else turns.push({ user: text, assistant: null })
      continue
    }
    if (message.role !== RUN_CONTEXT_ROLE.ASSISTANT) {
      throw new Error("invalid context role")
    }
    const last = turns.at(-1)
    if (!last) continue
    const full = assistantText(message, false)
    const brief = assistantText(message, true)
    last.assistant = last.assistant
      ? { full: `${last.assistant.full}\n\n${full}`, brief: `${last.assistant.brief}\n\n${brief}` }
      : { full, brief }
  }
  return turns
}

/** 估算一轮在给定详略下的 token 开销。 */
function turnTokens(turn: Turn, brief: boolean): number {
  const assistant = turn.assistant ? (brief ? turn.assistant.brief : turn.assistant.full) : ""
  return (
    estimateTokens(turn.user) +
    estimateTokens(assistant) +
    MESSAGE_OVERHEAD_TOKENS * (turn.assistant ? 2 : 1)
  )
}

export type ContextStats = {
  /** 送入模型的历史轮次数。 */
  keptTurns: number
  /** 因预算改为只保留工具名称与参数的轮次数。 */
  briefTurns: number
  /** 因预算整轮省略的最早轮次数。 */
  omittedTurns: number
}

/**
 * 将 Go 传入的有序上下文拆分为 Pi 历史消息与当前轮 prompt，并按模型窗口裁剪。
 * 约束：context 末尾必须对应本次请求的 userMessageId。
 *
 * 预算 = 上下文窗口 − 输出上限 − reservedTokens（系统提示与工具定义）− 安全余量。
 * 从最新一轮向前装入：优先保留完整工具输出；装不下时该轮及更早轮次只保留工具名称与参数；
 * 仍装不下则省略更早的轮次，并在保留的第一条用户消息前注明省略数量。
 */
export function buildPiContext(
  input: RunInput,
  model: Model<Api>,
  reservedTokens = 0
): { messages: AgentMessage[]; prompt: string; stats: ContextStats } {
  const current = input.context.at(-1)
  if (
    !current ||
    current.messageId !== input.userMessageId ||
    current.role !== RUN_CONTEXT_ROLE.USER
  ) {
    throw new Error("invalid run context")
  }
  let prompt = userText(current)

  const budget =
    model.contextWindow -
    model.maxTokens -
    reservedTokens -
    Math.ceil(model.contextWindow * SAFETY_MARGIN_RATIO)
  let remaining = budget - estimateTokens(prompt) - MESSAGE_OVERHEAD_TOKENS
  if (remaining < 0) throw new ContextTooLargeError()

  const turns = groupTurns(input.context.slice(0, -1))
  const kept: { turn: Turn; brief: boolean }[] = []
  let brief = false
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!
    if (!brief) {
      const cost = turnTokens(turn, false)
      if (cost <= remaining) {
        remaining -= cost
        kept.unshift({ turn, brief: false })
        continue
      }
      // 一旦某轮需要简化，更早的轮次也只保留简要记录，让详略随时间单调递减。
      brief = true
    }
    const cost = turnTokens(turn, true)
    if (cost > remaining) break
    remaining -= cost
    kept.unshift({ turn, brief: true })
  }

  const omittedTurns = turns.length - kept.length
  if (omittedTurns > 0) {
    const note = `[${omittedTurns} earlier conversation turn(s) omitted to fit the context window.]`
    const first = kept[0]
    if (first) first.turn = { ...first.turn, user: `${note}\n\n${first.turn.user}` }
    else prompt = `${note}\n\n${prompt}`
  }

  const messages: AgentMessage[] = []
  for (const { turn, brief: isBrief } of kept) {
    messages.push({
      role: RUN_CONTEXT_ROLE.USER,
      content: turn.user,
      timestamp: 0,
    })
    if (turn.assistant) {
      messages.push({
        role: RUN_CONTEXT_ROLE.ASSISTANT,
        content: [
          {
            type: RUN_CONTEXT_PART_TYPE.TEXT,
            text: isBrief ? turn.assistant.brief : turn.assistant.full,
          },
        ],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: emptyUsage,
        stopReason: "stop",
        timestamp: 0,
      })
    }
  }

  return {
    messages,
    prompt,
    stats: {
      keptTurns: kept.length,
      briefTurns: kept.filter((item) => item.brief).length,
      omittedTurns,
    },
  }
}
