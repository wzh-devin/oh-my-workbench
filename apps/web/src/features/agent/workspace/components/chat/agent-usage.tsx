import { useId, useState } from "react"
import { Popover as base_popover } from "@base-ui/react/popover"
import { APP_TOOL, MCP_TOOL, SKILL_TOOL } from "@workbench/agent-tools/enums"
import {
  BlocksIcon,
  BookOpenIcon,
  CpuIcon,
  DatabaseIcon,
  GaugeIcon,
  MessageSquareTextIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import pickerStyles from "@/components/arc/model-picker/model-picker.module.css"
import { feedbackActionStyles } from "@/components/arc/response-feedback/feedback-actions"
import { Badge } from "@/components/reui/badge"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import {
  type ChatMessage,
  type ChatModel,
  type ChatSessionUsage,
  type ChatUsage,
} from "../../api/chat-api"
import { useAgentWorkspace } from "../../hooks/agent-provider"

/** 上下文占用达到该比例时提示接近上限；Runtime 届时会开始省略较早的历史。 */
const CONTEXT_WARNING_RATIO = 0.8

const TAB_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const

const compactNumber = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
})

/** 将比例格式化为百分比；非零但不足 1% 时显示 <1%，避免读成未占用。 */
function formatPercent(ratio: number): string {
  if (ratio > 0 && ratio < 0.01) return "<1%"
  return `${(ratio * 100).toFixed(ratio < 0.1 ? 1 : 0)}%`
}

/** 提示总量；inputTokens 不含缓存部分，缓存读写同样计入本次发送的提示。 */
function promptTokens(usage: ChatSessionUsage): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
}

/** 与 agent-runtime/src/runtime/context.ts 一致的启发式 token 估算。 */
function estimateTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const char of text) {
    if (char.charCodeAt(0) < 128) ascii++
    else other++
  }
  return Math.ceil(ascii / 4) + other
}

/** 上下文占用：已用 token 与所对照的窗口；window 为 0 表示窗口未知。 */
type ContextFigure = { tokens: number; window: number }

/** 占用比例，可超过 1（切换到更小窗口的模型时）；窗口未知时返回 null。 */
function contextRatio({ tokens, window }: ContextFigure): number | null {
  return window > 0 ? tokens / window : null
}

/**
 * 以最近一次回复的上下文对照当前所选模型估算下一轮占用。
 * 切换模型后窗口取新模型的配置；新模型未声明窗口时无法得知 Runtime 的实际窗口，按未知处理。
 */
function estimateNextContext(
  latest: ChatUsage,
  selected: ChatModel | undefined
): ContextFigure {
  const sameModel = !selected || latest.modelConfigId === selected.id
  const window =
    selected?.contextWindow ?? (sameModel ? latest.contextWindow : 0)
  return { tokens: latest.contextTokens, window }
}

type BreakdownCategoryId =
  "system" | "messages" | "tools" | "apps" | "skills" | "mcp"

type BreakdownItem = {
  id: BreakdownCategoryId
  label: string
  tokens: number
  meta?: string
  icon: LucideIcon
  barClass: string
  dotClass: string
}

const CATEGORY_META: Record<
  BreakdownCategoryId,
  {
    label: string
    icon: LucideIcon
    barClass: string
    dotClass: string
  }
> = {
  system: {
    label: "系统提示词",
    icon: CpuIcon,
    barClass: "bg-slate-500 dark:bg-slate-400",
    dotClass: "bg-slate-500 dark:bg-slate-400",
  },
  messages: {
    label: "对话消息",
    icon: MessageSquareTextIcon,
    barClass: "bg-blue-500 dark:bg-blue-400",
    dotClass: "bg-blue-500 dark:bg-blue-400",
  },
  tools: {
    label: "工具调用",
    icon: WrenchIcon,
    barClass: "bg-amber-500 dark:bg-amber-400",
    dotClass: "bg-amber-500 dark:bg-amber-400",
  },
  apps: {
    label: "App",
    icon: BlocksIcon,
    barClass: "bg-emerald-500 dark:bg-emerald-400",
    dotClass: "bg-emerald-500 dark:bg-emerald-400",
  },
  skills: {
    label: "Skill",
    icon: BookOpenIcon,
    barClass: "bg-violet-500 dark:bg-violet-400",
    dotClass: "bg-violet-500 dark:bg-violet-400",
  },
  mcp: {
    label: "MCP",
    icon: DatabaseIcon,
    barClass: "bg-cyan-500 dark:bg-cyan-400",
    dotClass: "bg-cyan-500 dark:bg-cyan-400",
  },
}

/** 结合当前会话消息片段与模型实报上下文总量，量化各类上下文构成。 */
function estimateSessionContextBreakdown(
  messages: ChatMessage[],
  totalContextTokens: number
): BreakdownItem[] {
  let messagesRaw = 0
  let toolsRaw = 0
  let appsRaw = 0
  let skillsRaw = 0
  let mcpRaw = 0

  let messageCount = 0
  let toolCalls = 0
  let appCalls = 0
  let skillCalls = 0
  let mcpCalls = 0

  for (const message of messages) {
    messageCount += 1
    messagesRaw += 4
    for (const part of message.parts) {
      if (part.type === "text") {
        if (part.text) messagesRaw += estimateTokens(part.text)
      } else if (part.type === "file") {
        messagesRaw += estimateTokens(part.name ?? "") + 16
      } else if (part.type === "page_reference") {
        appsRaw += estimateTokens(`${part.name ?? ""} ${part.href ?? ""}`) + 8
        appCalls += 1
      } else if (part.type === "tool_call") {
        const name = part.toolName ?? ""
        const cost =
          estimateTokens(name) +
          estimateTokens(part.argsJson ?? "") +
          estimateTokens(part.output ?? "") +
          16
        if (name === SKILL_TOOL.LOAD) {
          skillsRaw += cost
          skillCalls += 1
        } else if (
          name === MCP_TOOL.SEARCH ||
          name === MCP_TOOL.CALL ||
          name.startsWith(MCP_TOOL.PREFIX)
        ) {
          mcpRaw += cost
          mcpCalls += 1
        } else if (
          name === APP_TOOL.LOAD ||
          name === APP_TOOL.CALL ||
          name.startsWith(APP_TOOL.PREFIX)
        ) {
          appsRaw += cost
          appCalls += 1
        } else {
          toolsRaw += cost
          toolCalls += 1
        }
      }
    }
  }

  const rawMap: Record<BreakdownCategoryId, number> = {
    system: 0,
    messages: messagesRaw,
    tools: toolsRaw,
    apps: appsRaw,
    skills: skillsRaw,
    mcp: mcpRaw,
  }

  const resolved: Record<BreakdownCategoryId, number> = {
    system: 0,
    messages: 0,
    tools: 0,
    apps: 0,
    skills: 0,
    mcp: 0,
  }

  if (totalContextTokens > 0) {
    const contentSum = messagesRaw + toolsRaw + appsRaw + skillsRaw + mcpRaw
    if (contentSum === 0) {
      resolved.system = totalContextTokens
    } else if (totalContextTokens > contentSum) {
      // 差额主要来自系统提示词、工具声明与协议包装开销
      resolved.system = totalContextTokens - contentSum
      resolved.messages = messagesRaw
      resolved.tools = toolsRaw
      resolved.apps = appsRaw
      resolved.skills = skillsRaw
      resolved.mcp = mcpRaw
    } else {
      // 估算值高于模型实报值（分词差异或运行时裁剪了早期历史）时按比例归一
      const systemReserve = Math.min(Math.round(totalContextTokens * 0.14), 900)
      const contentBudget = Math.max(0, totalContextTokens - systemReserve)
      resolved.system = systemReserve
      const keys: BreakdownCategoryId[] = [
        "messages",
        "tools",
        "apps",
        "skills",
        "mcp",
      ]
      let allocated = systemReserve
      let largestKey: BreakdownCategoryId = "messages"
      for (const key of keys) {
        if (rawMap[key] > rawMap[largestKey]) largestKey = key
        const share = Math.round((rawMap[key] / contentSum) * contentBudget)
        resolved[key] = share
        allocated += share
      }
      resolved[largestKey] = Math.max(
        0,
        resolved[largestKey] + (totalContextTokens - allocated)
      )
    }
  }

  const metaMap: Partial<Record<BreakdownCategoryId, string>> = {
    messages: messageCount > 0 ? `${messageCount} 条` : undefined,
    tools: toolCalls > 0 ? `${toolCalls} 次` : undefined,
    apps: appCalls > 0 ? `${appCalls} 次` : undefined,
    skills: skillCalls > 0 ? `${skillCalls} 次` : undefined,
    mcp: mcpCalls > 0 ? `${mcpCalls} 次` : undefined,
  }

  const order: BreakdownCategoryId[] = [
    "system",
    "messages",
    "tools",
    "apps",
    "skills",
    "mcp",
  ]
  return order.map((id) => ({
    id,
    ...CATEGORY_META[id],
    tokens: resolved[id],
    meta: metaMap[id],
  }))
}

/** 紧凑两列指标卡，用于展示本次/上次回复或当前会话的 token 摘要。 */
function CompactUsageGrid({ usage }: { usage: ChatSessionUsage }) {
  const prompt = promptTokens(usage)
  const uncached = Math.max(0, prompt - usage.cacheReadTokens)
  const cacheRate =
    prompt > 0 ? formatPercent(usage.cacheReadTokens / prompt) : "—"
  const metrics: { label: string; value: string; sub?: string }[] = [
    {
      label: "总消耗",
      value: compactNumber.format(prompt + usage.outputTokens),
      sub: usage.modelCalls > 0 ? `${usage.modelCalls} 次请求` : undefined,
    },
    {
      label: "输入 / 输出",
      value: `${compactNumber.format(prompt)} / ${compactNumber.format(usage.outputTokens)}`,
    },
    {
      label: "缓存命中",
      value: cacheRate,
      sub:
        usage.cacheReadTokens > 0
          ? compactNumber.format(usage.cacheReadTokens)
          : undefined,
    },
    {
      label: "未命中输入",
      value: compactNumber.format(uncached),
      sub:
        usage.cacheWriteTokens > 0
          ? `写入 ${compactNumber.format(usage.cacheWriteTokens)}`
          : undefined,
    },
  ]
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {metrics.map((item) => (
        <div
          key={item.label}
          className="flex flex-col gap-0.5 rounded-lg bg-muted/50 px-2.5 py-2"
        >
          <span className="text-xs text-muted-foreground">{item.label}</span>
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-xs font-medium text-foreground tabular-nums">
              {item.value}
            </span>
            {item.sub && (
              <span className="truncate text-xs text-muted-foreground tabular-nums">
                {item.sub}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

/** 统一上下文用量看板内容：供输入栏与消息操作行复用，展示分段进度条、6 类构成明细与单轮/本会话消耗切换。 */
function ContextUsageBoard({
  title,
  subtitle,
  fallbackWindow,
  figure,
  breakdown,
  turnLabel,
  turnUsage,
  sessionUsage,
  hoveredCategory,
  onHoverCategory,
}: {
  title: string
  subtitle?: string
  fallbackWindow?: number
  figure: ContextFigure | null
  breakdown: BreakdownItem[]
  turnLabel: string
  turnUsage?: ChatSessionUsage
  sessionUsage?: ChatSessionUsage | null
  hoveredCategory: BreakdownCategoryId | null
  onHoverCategory: (id: BreakdownCategoryId | null) => void
}) {
  const reduced = Boolean(useReducedMotion())
  const tabPillId = useId()
  const [usageTab, setUsageTab] = useState<"turn" | "session">("turn")

  const ratio = figure ? contextRatio(figure) : null
  const activeUsage =
    usageTab === "session" && sessionUsage ? sessionUsage : turnUsage
  const barDenominator = figure
    ? figure.window > 0
      ? Math.max(figure.window, figure.tokens)
      : Math.max(figure.tokens, 1)
    : 1

  return (
    <div className="flex max-h-(--available-height) flex-col gap-3 overflow-y-auto p-3.5">
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-medium text-foreground">{title}</span>
            {subtitle && (
              <span className="truncate text-xs text-muted-foreground">
                {subtitle}
              </span>
            )}
          </div>
          {figure ? (
            <div className="flex shrink-0 flex-col items-end gap-0.5">
              <span className="text-sm font-semibold text-foreground tabular-nums">
                {ratio === null ? "窗口未知" : formatPercent(ratio)}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {compactNumber.format(figure.tokens)}
                {figure.window > 0
                  ? ` / ${compactNumber.format(figure.window)}`
                  : ""}
              </span>
            </div>
          ) : (
            fallbackWindow && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                窗口 {compactNumber.format(fallbackWindow)}
              </span>
            )
          )}
        </div>

        {figure ? (
          <div
            role="img"
            aria-label={`${title} ${ratio === null ? `${compactNumber.format(figure.tokens)} tokens` : formatPercent(ratio)}`}
            className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
            onMouseLeave={() => onHoverCategory(null)}
          >
            {breakdown
              .filter((item) => item.tokens > 0)
              .map((item) => {
                const pct = (item.tokens / barDenominator) * 100
                const dimmed =
                  hoveredCategory !== null && hoveredCategory !== item.id
                return (
                  <div
                    key={item.id}
                    onMouseEnter={() => onHoverCategory(item.id)}
                    style={{ width: `${Math.max(pct, 1.2)}%` }}
                    className={cn(
                      "h-full transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] first:rounded-l-full last:rounded-r-full motion-reduce:transition-none",
                      item.barClass,
                      dimmed ? "opacity-30" : "opacity-100"
                    )}
                  />
                )
              })}
          </div>
        ) : (
          <div className="h-2 w-full rounded-full bg-muted" />
        )}

        {ratio !== null && ratio > 1 ? (
          <Badge variant="destructive-light" className="self-start">
            超出窗口，较早的对话会被省略
          </Badge>
        ) : (
          ratio !== null &&
          ratio >= CONTEXT_WARNING_RATIO && (
            <Badge variant="warning-light" className="self-start">
              接近上限，较早的对话会被省略
            </Badge>
          )
        )}
      </div>

      {figure ? (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-xs font-medium text-muted-foreground">
                上下文构成
              </span>
              <span className="text-xs text-muted-foreground">
                按本会话估算 · 缓存仍占上下文
              </span>
            </div>
            <ul
              className="flex flex-col gap-0.5"
              aria-label="上下文构成明细"
              onMouseLeave={() => onHoverCategory(null)}
            >
              {breakdown.map((item) => {
                const ItemIcon = item.icon
                const share =
                  figure.tokens > 0 ? item.tokens / figure.tokens : 0
                const empty = item.tokens === 0
                const isHovered = hoveredCategory === item.id
                return (
                  <li
                    key={item.id}
                    onMouseEnter={() => onHoverCategory(item.id)}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors",
                      isHovered && "bg-foreground/[0.06]",
                      empty && !isHovered && "opacity-60"
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          empty ? "bg-muted-foreground/35" : item.dotClass
                        )}
                      />
                      <ItemIcon
                        aria-hidden="true"
                        strokeWidth={1.75}
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="truncate text-xs font-medium text-foreground">
                        {item.label}
                      </span>
                      {item.meta && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {item.meta}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-baseline gap-2 tabular-nums">
                      <span className="text-xs font-medium text-foreground">
                        {empty ? "0" : compactNumber.format(item.tokens)}
                      </span>
                      <span className="w-9 text-right text-xs text-muted-foreground">
                        {empty ? "未占用" : formatPercent(share)}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>

          {activeUsage && (
            <div className="flex flex-col gap-2 border-t border-border pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Token 消耗
                </span>
                {sessionUsage ? (
                  <div
                    role="tablist"
                    aria-label="消耗统计范围"
                    className="inline-flex rounded-lg bg-muted p-0.5"
                  >
                    {(
                      [
                        ["turn", turnLabel],
                        ["session", "本会话累计"],
                      ] as const
                    ).map(([id, label]) => {
                      const selectedTab = usageTab === id
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={selectedTab}
                          onClick={() => setUsageTab(id)}
                          className={cn(
                            "relative rounded-md px-2 py-0.5 text-xs font-medium transition-colors",
                            selectedTab
                              ? "text-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {selectedTab && (
                            <motion.span
                              layoutId={tabPillId}
                              aria-hidden="true"
                              className="absolute inset-0 rounded-md bg-background shadow-2xs"
                              transition={
                                reduced ? { duration: 0 } : TAB_SPRING
                              }
                            />
                          )}
                          <span className="relative z-10">{label}</span>
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {turnLabel}
                  </span>
                )}
              </div>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={usageTab}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={
                    reduced
                      ? { opacity: 0, transition: { duration: 0 } }
                      : {
                          opacity: 0,
                          y: -4,
                          transition: { duration: 0.1, ease: REVEAL_EASE },
                        }
                  }
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { duration: 0.2, ease: REVEAL_EASE }
                  }
                >
                  <CompactUsageGrid usage={activeUsage} />
                </motion.div>
              </AnimatePresence>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          发送首条消息后，将在此展示当前会话的上下文占用与系统提示词、工具调用、App、Skill、MCP
          等构成明细。
        </p>
      )}
    </div>
  )
}

/** 回复操作行中的用量入口：复用统一上下文看板，按该条回复时刻的消息范围估算上下文构成。 */
export function AgentMessageUsage({
  usage,
  messageId,
}: {
  usage: ChatUsage
  messageId?: string
}) {
  const { live } = useAgentWorkspace()
  const [open, setOpen] = useState(false)
  const [hoveredCategory, setHoveredCategory] =
    useState<BreakdownCategoryId | null>(null)

  const model = live.models.find((item) => item.id === usage.modelConfigId)
  const figure: ContextFigure = {
    tokens: usage.contextTokens,
    window: usage.contextWindow || model?.contextWindow || 0,
  }

  const scopedMessages = (() => {
    if (!open) return []
    if (!messageId) return live.messages
    const index = live.messages.findIndex((item) => item.id === messageId)
    return index >= 0 ? live.messages.slice(0, index + 1) : live.messages
  })()
  const breakdown = open
    ? estimateSessionContextBreakdown(scopedMessages, figure.tokens)
    : []

  return (
    <base_popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setHoveredCategory(null)
        setOpen(next)
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <base_popover.Trigger
              render={
                <button
                  type="button"
                  className={feedbackActionStyles.iconButton}
                  aria-label="查看本次回复上下文与用量"
                />
              }
            />
          }
        >
          <GaugeIcon
            aria-hidden="true"
            className="size-[15px]"
            strokeWidth={1.75}
          />
        </TooltipTrigger>
        <TooltipContent side="bottom">用量</TooltipContent>
      </Tooltip>

      <base_popover.Portal>
        <base_popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className={pickerStyles.positioner}
        >
          <base_popover.Popup
            initialFocus={false}
            className={pickerStyles.menu}
            style={{ width: 344, maxWidth: "min(344px, calc(100vw - 24px))" }}
          >
            <ContextUsageBoard
              title="本次回复上下文"
              subtitle={model ? `由 ${model.name} 生成` : undefined}
              figure={figure}
              breakdown={breakdown}
              turnLabel="本次回复"
              turnUsage={usage}
              sessionUsage={live.sessionUsage}
              hoveredCategory={hoveredCategory}
              onHoverCategory={setHoveredCategory}
            />
          </base_popover.Popup>
        </base_popover.Positioner>
      </base_popover.Portal>
    </base_popover.Root>
  )
}

/** 以描边圆环表示占用比例；颜色随占用升高切换为警示与危险语义色。 */
function ContextRing({ ratio }: { ratio: number }) {
  const radius = 5.5
  const circumference = 2 * Math.PI * radius
  const tone =
    ratio >= 0.95
      ? "text-destructive"
      : ratio >= CONTEXT_WARNING_RATIO
        ? "text-warning"
        : "text-primary"
  return (
    <svg viewBox="0 0 14 14" aria-hidden="true" className="size-3.5 -rotate-90">
      <circle
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        strokeWidth="2"
        className="stroke-muted"
      />
      <circle
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        stroke="currentColor"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - Math.min(1, ratio))}
        className={tone}
      />
    </svg>
  )
}

/** 输入栏上下文看板：展示当前会话的上下文占用、分类构成明细与上次回复/本会话累计消耗。 */
export function AgentContextUsage() {
  const { active, live } = useAgentWorkspace()
  const [open, setOpen] = useState(false)
  const [hoveredCategory, setHoveredCategory] =
    useState<BreakdownCategoryId | null>(null)

  const inSession = Boolean(active?.saved) && live.sessionId === active?.id
  const latest = inSession
    ? [...live.messages]
        .reverse()
        .find((message) => message.role === "assistant" && message.usage)?.usage
    : undefined
  const selected =
    live.models.find((model) => model.id === active?.model) ?? live.models[0]
  const figure = latest ? estimateNextContext(latest, selected) : null
  const ratio = figure ? contextRatio(figure) : null
  const previousModel =
    latest?.modelConfigId && selected && latest.modelConfigId !== selected.id
      ? (live.models.find((model) => model.id === latest.modelConfigId)?.name ??
        "其他模型")
      : null

  const breakdown =
    open && figure && inSession
      ? estimateSessionContextBreakdown(live.messages, figure.tokens)
      : []

  const subtitle = selected
    ? `${selected.name}${previousModel ? `（上轮：${previousModel}）` : ""}`
    : undefined

  return (
    <base_popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setHoveredCategory(null)
        setOpen(next)
      }}
    >
      <base_popover.Trigger
        render={
          <button
            type="button"
            className={pickerStyles.trigger}
            aria-label={
              ratio === null
                ? "查看当前会话上下文用量"
                : `当前会话上下文已占用 ${formatPercent(ratio)}，查看构成明细`
            }
          />
        }
      >
        {ratio === null ? (
          <GaugeIcon
            aria-hidden="true"
            className="size-3.5"
            strokeWidth={1.75}
          />
        ) : (
          <>
            <ContextRing ratio={ratio} />
            <span className="text-xs tabular-nums">{formatPercent(ratio)}</span>
          </>
        )}
      </base_popover.Trigger>

      <base_popover.Portal>
        <base_popover.Positioner
          side="top"
          align="end"
          sideOffset={8}
          className={pickerStyles.positioner}
        >
          <base_popover.Popup
            initialFocus={false}
            className={pickerStyles.menu}
            style={{ width: 344, maxWidth: "min(344px, calc(100vw - 24px))" }}
          >
            <ContextUsageBoard
              title="当前会话上下文"
              subtitle={subtitle}
              fallbackWindow={selected?.contextWindow}
              figure={figure}
              breakdown={breakdown}
              turnLabel="上次回复"
              turnUsage={latest}
              sessionUsage={inSession ? live.sessionUsage : undefined}
              hoveredCategory={hoveredCategory}
              onHoverCategory={setHoveredCategory}
            />
          </base_popover.Popup>
        </base_popover.Positioner>
      </base_popover.Portal>
    </base_popover.Root>
  )
}
