import { useEffect, useState } from "react"
import { GaugeIcon } from "lucide-react"
import pickerStyles from "@/components/arc/model-picker/model-picker.module.css"
import { feedbackActionStyles } from "@/components/arc/response-feedback/feedback-actions"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  chatApi,
  type ChatModel,
  type ChatSessionUsage,
  type ChatUsage,
  type ChatUsageSummary,
} from "../../api/chat-api"
import { useAgentWorkspace } from "../../hooks/agent-provider"

/** 上下文占用达到该比例时提示接近上限；Runtime 届时会开始省略较早的历史。 */
const CONTEXT_WARNING_RATIO = 0.8

const fullNumber = new Intl.NumberFormat("zh-CN")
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

/** 提示与输出之和，即该口径下的总消耗。 */
function totalTokens(usage: ChatSessionUsage): number {
  return promptTokens(usage) + usage.outputTokens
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

/** 上下文占用：已用 / 窗口与进度条；超出窗口或接近上限时提示较早的历史会被省略。 */
function ContextSection({
  label,
  figure,
  note,
}: {
  label: string
  figure: ContextFigure
  note?: string
}) {
  const ratio = contextRatio(figure)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {compactNumber.format(figure.tokens)}
          {ratio === null
            ? " · 窗口未知"
            : ` / ${compactNumber.format(figure.window)} · ${formatPercent(ratio)}`}
        </span>
      </div>
      {ratio !== null && (
        <Progress
          value={Math.round(Math.min(1, ratio) * 100)}
          aria-label={label}
        />
      )}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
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
  )
}

/** token 明细：总消耗、输入（含缓存）、输出、缓存命中率与写入、模型请求次数。 */
function TokenRows({ usage }: { usage: ChatSessionUsage }) {
  const prompt = promptTokens(usage)
  const rows: [string, string][] = [
    ["总消耗", fullNumber.format(prompt + usage.outputTokens)],
    ["输入", fullNumber.format(prompt)],
    ["输出", fullNumber.format(usage.outputTokens)],
    [
      "缓存命中",
      prompt > 0
        ? `${formatPercent(usage.cacheReadTokens / prompt)} · ${fullNumber.format(usage.cacheReadTokens)}`
        : "—",
    ],
  ]
  if (usage.cacheWriteTokens > 0) {
    rows.push(["缓存写入", fullNumber.format(usage.cacheWriteTokens)])
  }
  if (usage.modelCalls > 0) {
    rows.push(["模型请求", fullNumber.format(usage.modelCalls)])
  }
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** 带标题的用量分组。 */
function UsageGroup({
  title,
  usage,
}: {
  title: string
  usage: ChatSessionUsage
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{title}</span>
      <TokenRows usage={usage} />
    </div>
  )
}

/** 回复操作行中的用量入口：该次回复的上下文与消耗，以及当前会话累计。 */
export function AgentMessageUsage({ usage }: { usage: ChatUsage }) {
  const { live } = useAgentWorkspace()
  const modelName = live.models.find(
    (model) => model.id === usage.modelConfigId
  )?.name

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  className={feedbackActionStyles.iconButton}
                  aria-label="查看用量"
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
      <PopoverContent side="top" align="start" className="gap-3">
        <PopoverHeader>
          <PopoverTitle>用量</PopoverTitle>
          {modelName && (
            <PopoverDescription className="text-xs">
              本次回复由 {modelName} 生成
            </PopoverDescription>
          )}
        </PopoverHeader>
        <ContextSection
          label="上下文"
          figure={{ tokens: usage.contextTokens, window: usage.contextWindow }}
        />
        <Separator />
        <UsageGroup title="本次回复" usage={usage} />
        {live.sessionUsage && (
          <>
            <Separator />
            <UsageGroup title="当前会话" usage={live.sessionUsage} />
          </>
        )}
      </PopoverContent>
    </Popover>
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

type SummaryState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: ChatUsageSummary }

/** 全部会话的累计消耗与按模型拆分；不同模型的分词与计价不同，拆分后才能看清构成。 */
function GlobalUsage({
  state,
  onRetry,
}: {
  state: SummaryState
  onRetry: () => void
}) {
  if (state.status === "loading") {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    )
  }
  if (state.status === "error") {
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">
          全部会话用量加载失败
        </span>
        <Button variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
      </div>
    )
  }
  const { total, models } = state.data
  const grand = totalTokens(total)
  if (grand === 0) {
    return <p className="text-sm text-muted-foreground">全部会话暂无用量</p>
  }
  return (
    <div className="flex flex-col gap-3">
      <UsageGroup title="全部会话" usage={total} />
      {models.length > 1 && (
        <ul className="flex flex-col gap-1.5 text-sm" aria-label="按模型拆分">
          {models.map((model) => {
            const tokens = totalTokens(model)
            return (
              <li
                key={`${model.modelConfigId}:${model.modelId}`}
                className="flex items-center justify-between gap-4"
              >
                <span className="min-w-0 truncate text-muted-foreground">
                  {model.name}
                </span>
                <span className="shrink-0 tabular-nums">
                  {compactNumber.format(tokens)} ·{" "}
                  {formatPercent(tokens / grand)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/**
 * 输入区的用量入口：圆环按当前所选模型的窗口估算本会话下一轮的上下文占用，
 * 弹层另列全部会话的累计消耗；全局汇总在每次打开时重新读取。
 */
export function AgentContextUsage() {
  const { active, live } = useAgentWorkspace()
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [summary, setSummary] = useState<SummaryState>({ status: "loading" })

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    chatApi.usage(controller.signal).then(
      (data) => setSummary({ status: "ready", data }),
      () => {
        if (!controller.signal.aborted) setSummary({ status: "error" })
      }
    )
    return () => controller.abort()
  }, [open, attempt])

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

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // 每次打开都重新读取全局汇总，加载态在事件中重置以免先闪出旧数据。
        if (next) setSummary({ status: "loading" })
        setOpen(next)
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            className={pickerStyles.trigger}
            aria-label={
              ratio === null
                ? "查看用量"
                : `上下文已占用 ${formatPercent(ratio)}，查看用量`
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
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} className="gap-3">
        <PopoverHeader>
          <PopoverTitle>用量</PopoverTitle>
        </PopoverHeader>
        {figure && (
          <>
            <ContextSection
              label="当前会话上下文"
              figure={figure}
              note={
                previousModel && selected
                  ? `上一轮由 ${previousModel} 计量，窗口按 ${selected.name} 估算`
                  : undefined
              }
            />
            <Separator />
          </>
        )}
        <GlobalUsage
          state={summary}
          onRetry={() => {
            setSummary({ status: "loading" })
            setAttempt((value) => value + 1)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
