import type { AgentMessage } from "@mariozechner/pi-agent-core"
import type { Api, AssistantMessage, Model } from "@mariozechner/pi-ai"
import { APP_TOOL, MCP_TOOL, SKILL_TOOL } from "@workbench/agent-tools/enums"
import {
  ContextTooLargeError,
  estimateTokens,
  groupTurns,
  MESSAGE_OVERHEAD_TOKENS,
  turnText,
  turnTokens,
  type HistoryTurn,
} from "./context.ts"
import type { ContextCheckpoint, RunContextMessage } from "./types.ts"
import { COMPACTION_PROMPT } from "../prompt/index.ts"

/**
 * 压缩窗口上限。超大窗口的模型也在此处压缩（与 Claude Code 在 1M 模型上的默认做法一致）：
 * 远在硬上限之前，延迟、成本与长距离召回就已明显变差。
 */
const COMPACT_WINDOW_CAP = 400_000
/** 超过压缩窗口的这一比例时，在固定边界遮蔽较早的工具输出。 */
const MASK_TRIGGER = 0.6
/** 遮蔽后仍超过这一比例时，把较早的轮次压缩为摘要。 */
const SUMMARY_TRIGGER = 0.75
/** 遮蔽与摘要都原样保留的最近历史（按估算）。 */
const RECENT_SHARE = 0.2
/**
 * 一次检查点至少要腾出的比例。每次移动边界都让缓存前缀失效一次，收益太小不如保留缓存
 * （同 Anthropic context editing 的 clear_at_least）。
 */
const MIN_SAVINGS = 0.1
/** Run 内遮蔽时保持完整的最近工具结果数（同 Anthropic clear_tool_uses 的默认 keep）。 */
const KEEP_TOOL_RESULTS = 3
/** 摘要请求的输出上限。 */
const SUMMARY_MAX_TOKENS = 8_192
/** 一张图片的估算开销。 */
const IMAGE_TOKENS = 1_500

/** Run 内被遮蔽的工具结果；不回放原文，模型需要时重新调用。 */
const MASKED_TOOL_RESULT =
  "[Earlier tool output omitted to save context. Call the tool again if you need it.]"

/**
 * 本次 Run 的压缩窗口：上下文窗口扣除输出预留，再封顶到 COMPACT_WINDOW_CAP；未知窗口为 0，不做阈值压缩。
 * 输出预留至多取窗口一半，声明的最大输出等于窗口的模型仍有可用空间。
 */
export function compactionWindow(model: Model<Api>): number {
  if (model.contextWindow <= 0) return 0
  const reserve = Math.min(model.maxTokens, Math.floor(model.contextWindow / 2))
  return Math.min(model.contextWindow - reserve, COMPACT_WINDOW_CAP)
}

/** 摘要请求的输出上限：小窗口至多取窗口的八分之一，给待摘要的对话留出空间；不超过模型声明的输出上限。 */
export function summaryMaxTokens(model: Model<Api>): number {
  let limit = SUMMARY_MAX_TOKENS
  if (model.contextWindow > 0)
    limit = Math.min(limit, Math.floor(model.contextWindow / 8))
  if (model.maxTokens > 0) limit = Math.min(limit, model.maxTokens)
  return limit
}

/** 估算一条 Pi 消息的 token 开销。 */
function estimateMessage(message: AgentMessage): number {
  const content = (message as { content?: unknown }).content
  if (typeof content === "string")
    return MESSAGE_OVERHEAD_TOKENS + estimateTokens(content)
  let tokens = MESSAGE_OVERHEAD_TOKENS
  if (!Array.isArray(content)) return tokens
  for (const block of content) {
    switch (block.type) {
      case "text":
        tokens += estimateTokens(block.text)
        break
      case "thinking":
        tokens += estimateTokens(block.thinking)
        break
      case "toolCall":
        tokens += estimateTokens(block.name + JSON.stringify(block.arguments))
        break
      case "image":
        tokens += IMAGE_TOKENS
        break
    }
  }
  return tokens
}

/** 遮蔽检查点覆盖该轮（边界为 0 表示从未遮蔽）。 */
function isMasked(turn: HistoryTurn, checkpoint: ContextCheckpoint): boolean {
  return checkpoint.maskSeq > 0 && turn.seq <= checkpoint.maskSeq
}

/** 加载应用、技能与查询 MCP 工具的结果是模型仍需要的接口定义和说明，Run 内遮蔽时保留。 */
function maskable(message: AgentMessage): boolean {
  return (
    message.role === "toolResult" &&
    message.toolName !== APP_TOOL.LOAD &&
    message.toolName !== SKILL_TOOL.LOAD &&
    message.toolName !== MCP_TOOL.SEARCH
  )
}

/** 一次压缩的估算报告：触发原因、阈值与压缩前后的上下文 token（与触发判断使用同一估算口径）。 */
export type CompactionReport = {
  trigger: "mask" | "summary" | "truncated" | "overflow"
  window: number
  thresholdTokens: number
  beforeTokens: number
  afterTokens: number
}

export type CompactorOptions = {
  model: Model<Api>
  /** 系统提示与工具定义的估算开销。 */
  reservedTokens: number
  checkpoint: ContextCheckpoint
  /** summarySeq 之后的历史，不含当前用户消息。 */
  history: RunContextMessage[]
  prompt: string
  lastContextTokens: number
  historyTruncated: boolean
  /** 调用模型生成摘要；供应商失败时返回 undefined，本次不建立摘要检查点。 */
  summarize: (
    transcript: string,
    signal: AbortSignal
  ) => Promise<string | undefined>
  /** 持久化移动后的检查点。 */
  save?: (checkpoint: ContextCheckpoint) => Promise<void>
  /** Run 内摘要后重新渲染历史（此时历史只剩摘要轮）。 */
  renderSummary: (summary: string) => AgentMessage[]
}

/**
 * 分级压缩会话上下文，供应商真实用量优先于估算：
 * 1. 遮蔽检查点：较早轮次的工具输出换成占位，保留调用名称与参数；不调用模型。
 * 2. 摘要检查点：遮蔽后仍过大时，把较早轮次交给模型写成交接摘要，摘要之前的消息不再发送。
 * 3. 兜底：供应商报告超窗时强制遮蔽并摘要全部历史，重试一次。
 * 检查点只在跨过阈值时前移并持久化，其余每轮只向后追加，保持前缀缓存稳定。
 */
export class ContextCompactor {
  readonly window: number
  checkpoint: ContextCheckpoint
  history: RunContextMessage[]
  private readonly options: CompactorOptions
  /** 渲染后的历史前缀与它在 Pi 消息列表中的长度。 */
  private rendered: AgentMessage[] = []
  private base = 0
  /** 上一次模型调用的真实上下文 token；0 表示还没有可信的测量。 */
  private lastCallTokens = 0
  /** 本次 Run 中位于该下标之前的工具结果已被遮蔽（相对 Run 起点）。 */
  private masked = 0
  private recovered = false
  /** 最近一次真正改动上下文的压缩报告；Trace 读取后清空，未压缩时为 undefined。 */
  report: CompactionReport | undefined

  constructor(options: CompactorOptions) {
    this.options = options
    this.window = compactionWindow(options.model)
    this.checkpoint = { ...options.checkpoint }
    this.history = options.history
  }

  /**
   * 首次请求前决定是否移动检查点。
   * 有上次真实用量时取它与估算的较小者：两者都偏大（上次调用含 Run 内的完整工具输出，而历史只保留摘录；
   * 估算把中文按一字一 token 计），较小者更接近实际。
   */
  async prepare(signal: AbortSignal): Promise<void> {
    const { model, reservedTokens, prompt } = this.options
    const promptTokens = estimateTokens(prompt) + MESSAGE_OVERHEAD_TOKENS
    if (
      model.contextWindow > 0 &&
      reservedTokens + promptTokens >
        model.contextWindow - Math.min(model.maxTokens, model.contextWindow / 2)
    ) {
      throw new ContextTooLargeError()
    }
    const turns = groupTurns(this.history)
    const next = { ...this.checkpoint }
    let projected = this.estimateHistory(turns, next) + promptTokens
    if (this.options.lastContextTokens > 0) {
      projected = Math.min(
        projected,
        this.options.lastContextTokens + promptTokens
      )
    }
    const beforeTokens = projected
    let trigger: CompactionReport["trigger"] = "mask"
    if (this.window > 0 && projected > MASK_TRIGGER * this.window) {
      const older = this.olderTurns(turns, next)
      let savings = 0
      for (const turn of turns.slice(0, older)) {
        if (turn.seq > next.maskSeq)
          savings += turnTokens(turn, false) - turnTokens(turn, true)
      }
      if (older > 0 && savings >= MIN_SAVINGS * this.window) {
        next.maskSeq = turns[older - 1]!.seq
        projected -= savings
      }
    }
    // A truncated history must converge again, whatever the window: summarize what remains.
    if (
      (this.window > 0 && projected > SUMMARY_TRIGGER * this.window) ||
      this.options.historyTruncated
    ) {
      if (
        await this.summarizeTurns(
          turns,
          this.olderTurns(turns, next),
          next,
          signal
        )
      )
        trigger = this.options.historyTruncated ? "truncated" : "summary"
    }
    if (
      next.maskSeq !== this.checkpoint.maskSeq ||
      next.summarySeq !== this.checkpoint.summarySeq
    ) {
      // Re-estimate what the next request will carry: summarized turns are gone, masked turns shrink.
      this.report = {
        trigger,
        window: this.window,
        thresholdTokens: Math.round(
          (trigger === "mask" ? MASK_TRIGGER : SUMMARY_TRIGGER) * this.window
        ),
        beforeTokens,
        afterTokens:
          this.estimateHistory(groupTurns(this.history), next) + promptTokens,
      }
    }
    await this.commit(next, "prepare")
  }

  /** 记录首次请求的历史前缀，之后每次请求都在其后拼接本次 Run 的消息。 */
  begin(history: AgentMessage[]): void {
    this.rendered = history
    this.base = history.length
  }

  /** 记录一次模型调用的真实上下文占用（提示 + 输出）。 */
  observe(message: AssistantMessage): void {
    const { input, output, cacheRead, cacheWrite } = message.usage
    this.lastCallTokens = input + output + cacheRead + cacheWrite
  }

  /**
   * Pi transformContext：每次模型请求前，用上次调用的真实用量加上其后新增的消息判断占用。
   * 超阈值时遮蔽本次 Run 较早的工具结果，仍过大时把全部历史压缩为摘要。
   * Pi 约定该钩子不得抛错：压缩失败时记录并按原样发送，超窗由兜底处理。
   */
  async transform(
    messages: AgentMessage[],
    signal: AbortSignal
  ): Promise<AgentMessage[]> {
    const run = messages.slice(this.base)
    if (this.window > 0 && this.lastCallTokens > 0) {
      try {
        const last = run.findLastIndex(
          (message) => message.role === "assistant"
        )
        let projected = this.lastCallTokens
        for (const message of run.slice(last + 1))
          projected += estimateMessage(message)
        const beforeTokens = projected
        let trigger: CompactionReport["trigger"] | undefined
        if (projected > MASK_TRIGGER * this.window) {
          const savings = this.maskRun(
            run,
            KEEP_TOOL_RESULTS,
            MIN_SAVINGS * this.window
          )
          projected -= savings
          if (savings > 0) trigger = "mask"
        }
        if (
          projected > SUMMARY_TRIGGER * this.window &&
          (await this.summarizeAll(signal))
        ) {
          trigger = "summary"
          projected = this.estimateRendered(run)
        }
        if (trigger) {
          this.report = {
            trigger,
            window: this.window,
            thresholdTokens: Math.round(
              (trigger === "mask" ? MASK_TRIGGER : SUMMARY_TRIGGER) *
                this.window
            ),
            beforeTokens,
            afterTokens: projected,
          }
        }
      } catch (error) {
        // A cancelled run ends in Pi right after this request; only report real failures.
        if (!signal.aborted)
          console.warn("[agent-runtime] context compaction failed", error)
      }
    }
    return [...this.rendered, ...this.maskedRun(run)]
  }

  /**
   * 供应商报告超窗后调用一次：只保留最新一个工具结果，并把全部历史压缩为摘要。
   * 有任何内容被压缩时返回 true，调用方据此重试。
   */
  async recover(
    messages: AgentMessage[],
    signal: AbortSignal
  ): Promise<boolean> {
    if (this.recovered) return false
    this.recovered = true
    const before = this.masked
    const run = messages.slice(this.base)
    const beforeTokens = this.estimateRendered(run)
    this.maskRun(run, 1, 0)
    const summarized = await this.summarizeAll(signal)
    const changed = this.masked > before || summarized
    if (changed) {
      this.report = {
        trigger: "overflow",
        window: this.window,
        thresholdTokens: this.options.model.contextWindow,
        beforeTokens,
        afterTokens: this.estimateRendered(run),
      }
    }
    return changed
  }

  /** 估算下一次请求实际发送的上下文：系统提示与工具、渲染后的历史前缀及遮蔽后的本次 Run 消息。 */
  private estimateRendered(run: AgentMessage[]): number {
    let tokens = this.options.reservedTokens
    for (const message of [...this.rendered, ...this.maskedRun(run)])
      tokens += estimateMessage(message)
    return tokens
  }

  /** 按检查点估算历史前缀（含系统提示与工具定义）。 */
  private estimateHistory(
    turns: HistoryTurn[],
    checkpoint: ContextCheckpoint
  ): number {
    let tokens = this.options.reservedTokens
    if (checkpoint.summary)
      tokens += estimateTokens(checkpoint.summary) + 2 * MESSAGE_OVERHEAD_TOKENS
    for (const turn of turns) {
      tokens += turnTokens(turn, isMasked(turn, checkpoint))
    }
    return tokens
  }

  /** 最近 RECENT_SHARE 之外的较早轮次数；最新一轮单独超出时所有轮次都算较早。 */
  private olderTurns(
    turns: HistoryTurn[],
    checkpoint: ContextCheckpoint
  ): number {
    let recent = 0
    for (let i = turns.length - 1; i >= 0; i--) {
      const turn = turns[i]!
      recent += turnTokens(turn, isMasked(turn, checkpoint))
      if (recent > RECENT_SHARE * this.window) return i + 1
    }
    return this.options.historyTruncated ? turns.length : 0
  }

  /**
   * 把前 older 轮与已有摘要交给模型合并为新摘要，写入 next。
   * 摘要请求本身也受窗口约束：放不下时改用遮蔽后的文本，仍放不下则丢弃最早的轮次。
   */
  private async summarizeTurns(
    turns: HistoryTurn[],
    older: number,
    next: ContextCheckpoint,
    signal: AbortSignal
  ): Promise<boolean> {
    if (older === 0) return false
    const { model, summarize } = this.options
    const limit =
      model.contextWindow > 0
        ? model.contextWindow -
          summaryMaxTokens(model) -
          estimateTokens(COMPACTION_PROMPT + next.summary) -
          MESSAGE_OVERHEAD_TOKENS * 2
        : Infinity
    let selected = turns.slice(0, older)
    let masked = false
    const size = () =>
      selected.reduce(
        (sum, turn) => sum + turnTokens(turn, masked || isMasked(turn, next)),
        0
      )
    if (size() > limit) masked = true
    while (selected.length > 1 && size() > limit) selected = selected.slice(1)
    const conversation = selected
      .map(
        (turn) =>
          `<turn>\n${turnText(turn, masked || isMasked(turn, next))}\n</turn>`
      )
      .join("\n")
    const transcript = [
      ...(next.summary
        ? [`<previous_summary>\n${next.summary}\n</previous_summary>`]
        : []),
      ...(selected.length < older
        ? [
            `[${older - selected.length} earliest turn(s) did not fit and are not shown.]`,
          ]
        : []),
      `<conversation>\n${conversation}\n</conversation>`,
    ].join("\n\n")
    const summary = await summarize(transcript, signal)
    if (!summary) return false
    const boundary = turns[older - 1]!.seq
    next.summarySeq = boundary
    next.summary = summary
    this.history = this.history.filter((message) => message.seq > boundary)
    return true
  }

  /** 把全部历史压缩为摘要，并把渲染前缀换成摘要轮。 */
  private async summarizeAll(signal: AbortSignal): Promise<boolean> {
    const turns = groupTurns(this.history)
    const next = { ...this.checkpoint }
    if (!(await this.summarizeTurns(turns, turns.length, next, signal)))
      return false
    await this.commit(next, "run")
    this.rendered = this.options.renderSummary(next.summary)
    return true
  }

  /**
   * 遮蔽本次 Run 中除最新 keep 个以外的工具结果；腾出的估算 token 不足 minimum 时不动边界。
   * 返回腾出的估算 token。
   */
  private maskRun(run: AgentMessage[], keep: number, minimum: number): number {
    const results = run.flatMap((message, index) =>
      maskable(message) ? [index] : []
    )
    const candidates = results.slice(0, Math.max(results.length - keep, 0))
    const end = (candidates.at(-1) ?? -1) + 1
    if (end <= this.masked) return 0
    let savings = 0
    for (const index of candidates) {
      if (index >= this.masked)
        savings += Math.max(
          estimateMessage(run[index]!) - estimateTokens(MASKED_TOOL_RESULT),
          0
        )
    }
    if (savings < minimum) return 0
    this.masked = end
    console.info("[agent-runtime] masked earlier tool results in run", {
      modelId: this.options.model.id,
      masked: end,
      savings,
    })
    return savings
  }

  /** 按当前遮蔽边界渲染本次 Run 的消息。 */
  private maskedRun(run: AgentMessage[]): AgentMessage[] {
    return run.map((message, index) =>
      index < this.masked && maskable(message)
        ? ({
            ...message,
            content: [{ type: "text", text: MASKED_TOOL_RESULT }],
          } as AgentMessage)
        : message
    )
  }

  /** 检查点有变化时持久化并记录。 */
  private async commit(next: ContextCheckpoint, phase: string): Promise<void> {
    if (
      next.summarySeq === this.checkpoint.summarySeq &&
      next.maskSeq === this.checkpoint.maskSeq
    )
      return
    await this.options.save?.(next)
    console.info("[agent-runtime] context checkpoint moved", {
      modelId: this.options.model.id,
      phase,
      from: {
        summarySeq: this.checkpoint.summarySeq,
        maskSeq: this.checkpoint.maskSeq,
      },
      to: { summarySeq: next.summarySeq, maskSeq: next.maskSeq },
    })
    this.checkpoint = next
  }
}
