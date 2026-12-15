import { useEffect, useMemo, useState } from "react"
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatDateTime } from "@/lib/format-date-time"
import { traceApi } from "../api/trace-api"
import {
  TRACE_KIND,
  TRACE_LEVEL,
  TRACE_STATUS,
  type TraceScore,
  type TraceSpan,
  type TraceSpanPayload,
} from "../types/trace"
import {
  formatCost,
  formatDurationMs,
  formatPercent,
  formatTokenCount,
  OBSERVATION_TYPE_LABEL,
  spanCostTotal,
  stringifyMessagesForDiff,
  TOOL_OUTCOME_LABEL,
  traceStatusBadgeVariant,
} from "../utils/trace-helpers"
import { getSpanKindTag } from "./trace-flow-list"
import { TraceScorePanel } from "./trace-score-panel"

interface TraceInspectorProps {
  span: TraceSpan | null
  previousLlmSpan: TraceSpan | null
  parentSpan?: TraceSpan | null
  childSpans?: readonly TraceSpan[]
  compactionSpans: readonly TraceSpan[]
  hasPrevSpan?: boolean
  hasNextSpan?: boolean
  onStepPrev?: () => void
  onStepNext?: () => void
  onSelectSpan: (span: TraceSpan) => void
  onClose?: () => void
  /** 当前 Run 的评分；仅 Run 根节点展示评价区。 */
  scores?: readonly TraceScore[]
  onScoreSaved?: (score: TraceScore) => void
  onScoreDeleted?: (id: string) => void
}

type InspectorTab = "overview" | "prompt" | "args" | "result" | "diff" | "raw"

/** 已在概述中单独呈现、不再进入属性列表的 attrs 键。 */
const OVERVIEW_ATTR_KEYS = new Set([
  "schemaVersion",
  "level",
  "statusMessage",
  "outcome",
  "category",
  "toolCallId",
  "cacheHitRate",
  "usage",
  "cost",
  "modelParameters",
  "provider",
  "modelId",
  "responseModel",
  "protocol",
  "finishReason",
  "outputTokensPerSec",
  "costTotal",
  "costWarning",
  "costExceeded",
  "approvalWaitMs",
  "executionMs",
  "argsStreamMs",
  "reasoningTokensEstimated",
  "beforeTokens",
  "afterTokens",
  "savedTokens",
  "thresholdTokens",
  "trigger",
])

/** 压缩触发原因的中文标签。 */
const COMPACTION_TRIGGER_LABEL: Record<string, string> = {
  mask: "超过遮蔽阈值",
  summary: "超过摘要阈值",
  truncated: "历史已截断",
  overflow: "供应商返回超窗",
}

/** 成本明细的展示顺序与标签。 */
const COST_ROWS = [
  { key: "input", label: "新输入" },
  { key: "cacheRead", label: "缓存读" },
  { key: "cacheWrite", label: "缓存写" },
  { key: "output", label: "输出" },
] as const

/** 结构化键值对信息行。 */
function MetaRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-baseline gap-3 text-xs">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1 text-foreground">{children}</div>
    </div>
  )
}

/**
 * 节点详情检查器：
 * 顶部紧凑类型标签与步进控制 + 齐平底线 Tabs + 结构化「概述」键值对与内容分区。
 */
export function TraceInspector({
  span,
  previousLlmSpan,
  parentSpan = null,
  childSpans = [],
  compactionSpans,
  hasPrevSpan = false,
  hasNextSpan = false,
  onStepPrev,
  onStepNext,
  onSelectSpan,
  onClose,
  scores = [],
  onScoreSaved,
  onScoreDeleted,
}: TraceInspectorProps) {
  const [payloadState, setPayloadState] = useState<{
    spanId: string
    data: TraceSpanPayload | null
    error: string | null
  } | null>(null)
  const [prevPayloadState, setPrevPayloadState] = useState<{
    spanId: string
    data: TraceSpanPayload | null
  } | null>(null)
  const [copied, setCopied] = useState(false)
  const [systemExpanded, setSystemExpanded] = useState(false)
  const [thinkingExpanded, setThinkingExpanded] = useState(true)
  const [selectedTab, setSelectedTab] = useState<{
    spanId: string
    tab: InspectorTab
  } | null>(null)

  const tab: InspectorTab =
    span && selectedTab?.spanId === span.id ? selectedTab.tab : "overview"
  const setTab = (next: InspectorTab) => {
    if (span) setSelectedTab({ spanId: span.id, tab: next })
  }

  const cachedPayload = span?.hasPayload
    ? traceApi.getCachedPayload(span.id)
    : undefined
  const activePayloadState =
    span && payloadState?.spanId === span.id ? payloadState : null
  const payload = cachedPayload ?? activePayloadState?.data ?? null
  const error = activePayloadState?.error ?? null
  const loading = Boolean(
    span?.hasPayload && !cachedPayload && !activePayloadState
  )

  useEffect(() => {
    if (!span || !span.hasPayload || traceApi.getCachedPayload(span.id)) return
    const controller = new AbortController()
    traceApi
      .getSpanPayload(span.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setPayloadState({ spanId: span.id, data, error: null })
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setPayloadState({
          spanId: span.id,
          data: null,
          error: err instanceof Error ? err.message : "加载载荷失败",
        })
      })
    return () => controller.abort()
  }, [span])

  const prevPayload =
    previousLlmSpan && prevPayloadState?.spanId === previousLlmSpan.id
      ? prevPayloadState.data
      : null

  useEffect(() => {
    if (tab !== "diff" || !previousLlmSpan?.hasPayload) return
    const controller = new AbortController()
    traceApi
      .getSpanPayload(previousLlmSpan.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setPrevPayloadState({ spanId: previousLlmSpan.id, data })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPrevPayloadState({ spanId: previousLlmSpan.id, data: null })
        }
      })
    return () => controller.abort()
  }, [tab, previousLlmSpan])

  const diffResult = useMemo(() => {
    if (tab !== "diff" || !payload || !prevPayload) return null
    const prevText = stringifyMessagesForDiff(prevPayload.payload.messages)
    const currText = stringifyMessagesForDiff(payload.payload.messages)
    const prevLines = prevText.split("\n")
    const currLines = currText.split("\n")
    let commonLines = 0
    while (
      commonLines < prevLines.length &&
      commonLines < currLines.length &&
      prevLines[commonLines] === currLines[commonLines]
    ) {
      commonLines++
    }
    return {
      commonLines,
      addedLines: currLines.slice(commonLines),
      removedLines: prevLines.slice(commonLines),
    }
  }, [tab, payload, prevPayload])

  if (!span) {
    return (
      <div className="flex h-full items-center justify-center bg-background p-6 text-sm text-muted-foreground">
        在左侧选择一个步骤查看详情
      </div>
    )
  }

  const kindTag = getSpanKindTag(span)
  const isError = span.level === TRACE_LEVEL.ERROR
  const isRun = span.kind === TRACE_KIND.RUN
  const isTool =
    span.kind === TRACE_KIND.TOOL_CALL || span.kind === TRACE_KIND.TOOL_APPROVAL
  const isLlm = span.kind === TRACE_KIND.LLM_CALL

  const attrs = span.attrs ?? {}
  const usage =
    attrs.usage && typeof attrs.usage === "object"
      ? (attrs.usage as Record<string, number>)
      : null
  const cacheHitRate =
    typeof attrs.cacheHitRate === "number" ? attrs.cacheHitRate : null
  const messages = Array.isArray(payload?.payload?.messages)
    ? (payload.payload.messages as Record<string, unknown>[])
    : []
  const toolSchemas = Array.isArray(payload?.toolSchemas)
    ? (payload.toolSchemas as Record<string, unknown>[])
    : []
  const systemPromptText =
    typeof payload?.systemPrompt === "string"
      ? payload.systemPrompt
      : payload?.systemPrompt
        ? JSON.stringify(payload.systemPrompt, null, 2)
        : ""
  const thinkingText =
    typeof payload?.payload?.thinkingText === "string"
      ? payload.payload.thinkingText
      : ""
  const assistantText =
    typeof payload?.payload?.assistantText === "string"
      ? payload.payload.assistantText
      : ""
  const toolCalls = Array.isArray(payload?.payload?.toolCalls)
    ? (payload.payload.toolCalls as Record<string, unknown>[])
    : []
  const argsJson =
    typeof payload?.payload?.argsJson === "string"
      ? payload.payload.argsJson
      : null
  const toolOutput =
    typeof payload?.payload?.output === "string" ? payload.payload.output : null

  const totalTokens = usage
    ? (usage.inputTokens ?? 0) +
      (usage.cacheReadTokens ?? 0) +
      (usage.cacheWriteTokens ?? 0) +
      (usage.outputTokens ?? 0)
    : 0

  const modelParameters =
    attrs.modelParameters && typeof attrs.modelParameters === "object"
      ? (attrs.modelParameters as Record<string, unknown>)
      : null
  const cost =
    attrs.cost && typeof attrs.cost === "object"
      ? (attrs.cost as Record<string, number>)
      : null
  // Go writes the run total onto the root when the run ends; a live root sums the generations under it so far.
  const costTotal = isRun
    ? typeof attrs.costTotal === "number"
      ? attrs.costTotal
      : childSpans.reduce((sum, child) => sum + spanCostTotal(child), 0)
    : spanCostTotal(span)
  const numberAttr = (key: string) =>
    typeof attrs[key] === "number" ? (attrs[key] as number) : null
  const metricRows: { label: string; value: string }[] = [
    ...(numberAttr("argsStreamMs") !== null
      ? [
          {
            label: "参数生成",
            value: formatDurationMs(numberAttr("argsStreamMs")!),
          },
        ]
      : []),
    ...(numberAttr("approvalWaitMs") !== null
      ? [
          {
            label: "审批等待",
            value: formatDurationMs(numberAttr("approvalWaitMs")!),
          },
          {
            label: "执行耗时",
            value: formatDurationMs(numberAttr("executionMs") ?? 0),
          },
        ]
      : []),
    ...(numberAttr("reasoningTokensEstimated") !== null
      ? [
          {
            label: "推理 token",
            value: `约 ${formatTokenCount(numberAttr("reasoningTokensEstimated")!)}（按思考文本估算）`,
          },
        ]
      : []),
    ...(typeof attrs.trigger === "string"
      ? [
          {
            label: "触发原因",
            value: COMPACTION_TRIGGER_LABEL[attrs.trigger] ?? attrs.trigger,
          },
        ]
      : []),
    ...(numberAttr("beforeTokens") !== null
      ? [
          {
            label: "压缩前后",
            value: `约 ${formatTokenCount(numberAttr("beforeTokens")!)} → ${formatTokenCount(numberAttr("afterTokens") ?? 0)}，节省 ${formatTokenCount(numberAttr("savedTokens") ?? 0)}`,
          },
        ]
      : []),
    ...(numberAttr("thresholdTokens")
      ? [
          {
            label: "触发阈值",
            value: `${formatTokenCount(numberAttr("thresholdTokens")!)} tokens`,
          },
        ]
      : []),
  ]
  const costWarning = numberAttr("costWarning")
  const outcome = typeof attrs.outcome === "string" ? attrs.outcome : null
  const showStatusMessage =
    Boolean(span.statusMessage) &&
    (span.level !== TRACE_LEVEL.DEFAULT ||
      span.status === TRACE_STATUS.CANCELLED)
  const scalarAttrs = Object.entries(attrs)
    .filter(
      ([key, value]) =>
        !OVERVIEW_ATTR_KEYS.has(key) &&
        value !== null &&
        value !== "" &&
        (typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean")
    )
    .sort(([a], [b]) => a.localeCompare(b))
  const modelRows: { label: string; value: string }[] = isLlm
    ? [
        { label: "服务商", value: String(attrs.provider ?? "") },
        { label: "模型", value: String(attrs.modelId ?? "") },
        {
          label: "响应模型",
          value:
            attrs.responseModel && attrs.responseModel !== attrs.modelId
              ? String(attrs.responseModel)
              : "",
        },
        { label: "协议", value: String(attrs.protocol ?? "") },
        { label: "结束原因", value: String(attrs.finishReason ?? "") },
        {
          label: "思考强度",
          value: String(modelParameters?.thinkingLevel ?? ""),
        },
        {
          label: "最大输出",
          value:
            typeof modelParameters?.maxTokens === "number"
              ? formatTokenCount(modelParameters.maxTokens)
              : "",
        },
        {
          label: "生成速率",
          value:
            typeof attrs.outputTokensPerSec === "number"
              ? `${attrs.outputTokensPerSec} tok/s`
              : "",
        },
      ].filter((row) => row.value !== "")
    : []

  const copyRaw = async () => {
    await navigator.clipboard.writeText(
      JSON.stringify({ span, payload }, null, 2)
    )
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const retryLoadPayload = () => {
    setPayloadState(null)
    void traceApi
      .getSpanPayload(span.id)
      .then((data) => setPayloadState({ spanId: span.id, data, error: null }))
      .catch((e: unknown) =>
        setPayloadState({
          spanId: span.id,
          data: null,
          error: e instanceof Error ? e.message : "重试失败",
        })
      )
  }

  const availableTabs: { id: InspectorTab; label: string }[] = [
    { id: "overview", label: "概述" },
    ...(isLlm
      ? [
          { id: "prompt" as const, label: "输入 Prompt" },
          ...(previousLlmSpan
            ? [{ id: "diff" as const, label: "Prefix Diff" }]
            : []),
        ]
      : isTool
        ? [
            { id: "args" as const, label: "参数" },
            { id: "result" as const, label: "结果" },
          ]
        : []),
    { id: "raw", label: "Raw JSON" },
  ]

  const headerSubtitle = [
    span.turnIndex > 0 ? `第 ${span.turnIndex} 轮` : null,
    `第 ${span.seq} 步`,
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    // Remounted per span (keyed by the caller), so stepping between spans fades the details in.
    <div className="flex h-full min-h-0 animate-in flex-col bg-background duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none">
      {/* 紧凑头部：类型标签 + 轮次步号 + 步进与关闭 */}
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "inline-flex shrink-0 items-center rounded-sm px-1.5 py-0.5 text-xs font-medium",
              isError ? "bg-destructive/12 text-destructive" : kindTag.className
            )}
          >
            {kindTag.label}
          </span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {headerSubtitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onStepPrev && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="上一个步骤"
              title="上一个步骤 (K)"
              disabled={!hasPrevSpan}
              onClick={onStepPrev}
            >
              <ChevronUpIcon aria-hidden="true" />
            </Button>
          )}
          {onStepNext && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="下一个步骤"
              title="下一个步骤 (J)"
              disabled={!hasNextSpan}
              onClick={onStepNext}
            >
              <ChevronDownIcon aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copied ? "已复制 JSON" : "复制 JSON"}
            title={copied ? "已复制" : "复制 JSON"}
            onClick={() => void copyRaw()}
          >
            {copied ? (
              <CheckIcon aria-hidden="true" />
            ) : (
              <CopyIcon aria-hidden="true" />
            )}
          </Button>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭详情面板"
              onClick={onClose}
            >
              <XIcon aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* 齐平底线 Tabs：修复下划线溢出边界问题 */}
      <Tabs
        value={tab}
        onValueChange={(next) => setTab(next as InspectorTab)}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="border-b border-border px-4">
          <TabsList variant="line" className="h-9 gap-4 rounded-none p-0">
            {availableTabs.map((item) => (
              <TabsTrigger
                key={item.id}
                value={item.id}
                className="h-9 rounded-none px-0.5 py-0 text-xs group-data-horizontal/tabs:after:bottom-0"
              >
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div
            key={tab}
            className="flex animate-in flex-col gap-5 px-4 py-4 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
          >
            {loading ? (
              <div
                className="flex flex-col gap-3"
                role="status"
                aria-live="polite"
              >
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : error ? (
              <Alert variant="destructive">
                <AlertCircleIcon aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
                <AlertAction>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={retryLoadPayload}
                  >
                    重试
                  </Button>
                </AlertAction>
              </Alert>
            ) : (
              <>
                <TabsContent value="overview" className="flex flex-col gap-5">
                  {/* 结构化基础信息键值对 */}
                  <section className="flex flex-col gap-2">
                    <MetaRow label="名称">
                      <span className="font-medium">{span.name}</span>
                    </MetaRow>
                    <MetaRow label="类型">
                      <span className="font-mono text-muted-foreground">
                        {OBSERVATION_TYPE_LABEL[span.kind] ?? "span"} ·{" "}
                        {span.kind}
                      </span>
                    </MetaRow>
                    <MetaRow label="状态">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={traceStatusBadgeVariant(span.status)}>
                          {span.status}
                        </Badge>
                        {span.level === TRACE_LEVEL.WARNING && (
                          <Badge variant="warning-light">warning</Badge>
                        )}
                        {span.level === TRACE_LEVEL.ERROR &&
                          span.status === TRACE_STATUS.OK && (
                            <Badge variant="destructive-light">error</Badge>
                          )}
                      </div>
                    </MetaRow>
                    {outcome && (
                      <MetaRow label="结局">
                        <span>{TOOL_OUTCOME_LABEL[outcome] ?? outcome}</span>
                      </MetaRow>
                    )}
                    {parentSpan && (
                      <MetaRow label="上级步骤">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => onSelectSpan(parentSpan)}
                        >
                          <span className="truncate">{parentSpan.name}</span>
                          <ArrowUpRightIcon aria-hidden="true" />
                        </Button>
                      </MetaRow>
                    )}
                    {span.ttftMs ? (
                      <MetaRow label="首字耗时">
                        <span className="font-mono tabular-nums">
                          {formatDurationMs(span.ttftMs)}
                        </span>
                      </MetaRow>
                    ) : null}
                    {cacheHitRate !== null && cacheHitRate > 0 ? (
                      <MetaRow label="缓存命中">
                        <span className="font-mono tabular-nums">
                          {formatPercent(cacheHitRate)}
                        </span>
                      </MetaRow>
                    ) : null}
                    {typeof attrs.category === "string" && (
                      <MetaRow label="分类">
                        <Badge variant="outline">{attrs.category}</Badge>
                      </MetaRow>
                    )}
                    {typeof attrs.toolCallId === "string" && (
                      <MetaRow label="调用 ID">
                        <span className="font-mono text-muted-foreground">
                          {attrs.toolCallId}
                        </span>
                      </MetaRow>
                    )}
                  </section>

                  {showStatusMessage && (
                    <Alert
                      variant={
                        span.level === TRACE_LEVEL.ERROR
                          ? "destructive"
                          : span.level === TRACE_LEVEL.WARNING
                            ? "warning"
                            : "default"
                      }
                    >
                      <AlertCircleIcon aria-hidden="true" />
                      <AlertDescription>{span.statusMessage}</AlertDescription>
                    </Alert>
                  )}

                  {isRun && onScoreSaved && onScoreDeleted && (
                    <>
                      <Separator />
                      <TraceScorePanel
                        key={span.runId}
                        runId={span.runId}
                        scores={scores.filter(
                          (score) => score.runId === span.runId && !score.spanId
                        )}
                        onSaved={onScoreSaved}
                        onDeleted={onScoreDeleted}
                      />
                    </>
                  )}

                  {modelRows.length > 0 && (
                    <>
                      <Separator />
                      <section className="flex flex-col gap-2">
                        <span className="text-xs font-medium text-muted-foreground">
                          模型
                        </span>
                        {modelRows.map((row) => (
                          <MetaRow key={row.label} label={row.label}>
                            <span className="font-mono tabular-nums">
                              {row.value}
                            </span>
                          </MetaRow>
                        ))}
                      </section>
                    </>
                  )}

                  {metricRows.length > 0 && (
                    <>
                      <Separator />
                      <section className="flex flex-col gap-2">
                        <span className="text-xs font-medium text-muted-foreground">
                          指标
                        </span>
                        {metricRows.map((row) => (
                          <MetaRow key={row.label} label={row.label}>
                            <span className="font-mono tabular-nums">
                              {row.value}
                            </span>
                          </MetaRow>
                        ))}
                      </section>
                    </>
                  )}

                  {/* Token 分布（LLM 节点与 Run 根节点） */}
                  {usage && totalTokens > 0 && (
                    <>
                      <Separator />
                      <section className="flex flex-col gap-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-muted-foreground">
                            Token 分布
                          </span>
                          <span className="font-mono text-muted-foreground tabular-nums">
                            共 {formatTokenCount(totalTokens)} tokens
                          </span>
                        </div>
                        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          {(usage.cacheReadTokens ?? 0) > 0 && (
                            <div
                              title={`缓存读: ${usage.cacheReadTokens}`}
                              className="h-full bg-emerald-500/80 dark:bg-emerald-400/80"
                              style={{
                                width: `${((usage.cacheReadTokens ?? 0) / totalTokens) * 100}%`,
                              }}
                            />
                          )}
                          {(usage.cacheWriteTokens ?? 0) > 0 && (
                            <div
                              title={`缓存写: ${usage.cacheWriteTokens}`}
                              className="h-full bg-amber-500/80 dark:bg-amber-400/80"
                              style={{
                                width: `${((usage.cacheWriteTokens ?? 0) / totalTokens) * 100}%`,
                              }}
                            />
                          )}
                          {(usage.inputTokens ?? 0) > 0 && (
                            <div
                              title={`新输入: ${usage.inputTokens}`}
                              className="h-full bg-sky-500/80 dark:bg-sky-400/80"
                              style={{
                                width: `${((usage.inputTokens ?? 0) / totalTokens) * 100}%`,
                              }}
                            />
                          )}
                          {(usage.outputTokens ?? 0) > 0 && (
                            <div
                              title={`输出: ${usage.outputTokens}`}
                              className="h-full bg-violet-500/80 dark:bg-violet-400/80"
                              style={{
                                width: `${((usage.outputTokens ?? 0) / totalTokens) * 100}%`,
                              }}
                            />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                          <div className="flex items-center gap-1.5">
                            <span className="size-2 rounded-full bg-emerald-500/80 dark:bg-emerald-400/80" />
                            <span className="text-muted-foreground">
                              缓存读
                            </span>
                            <span className="font-mono font-medium text-foreground">
                              {formatTokenCount(usage.cacheReadTokens ?? 0)}
                            </span>
                          </div>
                          {(usage.cacheWriteTokens ?? 0) > 0 && (
                            <div className="flex items-center gap-1.5">
                              <span className="size-2 rounded-full bg-amber-500/80 dark:bg-amber-400/80" />
                              <span className="text-muted-foreground">
                                缓存写
                              </span>
                              <span className="font-mono font-medium text-foreground">
                                {formatTokenCount(usage.cacheWriteTokens ?? 0)}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center gap-1.5">
                            <span className="size-2 rounded-full bg-sky-500/80 dark:bg-sky-400/80" />
                            <span className="text-muted-foreground">
                              新输入
                            </span>
                            <span className="font-mono font-medium text-foreground">
                              {formatTokenCount(usage.inputTokens ?? 0)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="size-2 rounded-full bg-violet-500/80 dark:bg-violet-400/80" />
                            <span className="text-muted-foreground">输出</span>
                            <span className="font-mono font-medium text-foreground">
                              {formatTokenCount(usage.outputTokens ?? 0)}
                            </span>
                          </div>
                        </div>
                      </section>
                    </>
                  )}

                  {costTotal > 0 && (
                    <section className="flex flex-col gap-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-muted-foreground">
                          成本
                        </span>
                        <span className="font-mono font-medium text-foreground tabular-nums">
                          {formatCost(costTotal)}
                        </span>
                      </div>
                      {isRun && costWarning ? (
                        <MetaRow label="告警阈值">
                          <span className="font-mono tabular-nums">
                            {formatCost(costWarning)}
                          </span>
                        </MetaRow>
                      ) : null}
                      {cost &&
                        COST_ROWS.filter((row) => (cost[row.key] ?? 0) > 0).map(
                          (row) => (
                            <MetaRow key={row.key} label={row.label}>
                              <span className="font-mono tabular-nums">
                                {formatCost(cost[row.key] ?? 0)}
                              </span>
                            </MetaRow>
                          )
                        )}
                    </section>
                  )}

                  {/* LLM 输出：思考过程 + 模型回复 + 触发工具 */}
                  {isLlm && (
                    <>
                      {thinkingText && (
                        <section className="flex flex-col gap-2">
                          <button
                            type="button"
                            onClick={() => setThinkingExpanded((v) => !v)}
                            className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                          >
                            {thinkingExpanded ? (
                              <ChevronDownIcon
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            ) : (
                              <ChevronRightIcon
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            )}
                            <span>思考过程</span>
                          </button>
                          {thinkingExpanded && (
                            <pre className="border-l-2 border-border pl-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                              {thinkingText}
                            </pre>
                          )}
                        </section>
                      )}

                      {assistantText && (
                        <section className="flex flex-col gap-1.5">
                          <span className="text-xs font-medium text-muted-foreground">
                            模型回复
                          </span>
                          <div className="text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                            {assistantText}
                          </div>
                        </section>
                      )}

                      {toolCalls.length > 0 && (
                        <section className="flex flex-col gap-2">
                          <span className="text-xs font-medium text-muted-foreground">
                            触发的工具调用 ({toolCalls.length})
                          </span>
                          <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
                            {toolCalls.map((call, idx) => {
                              const callName = String(call.name ?? "tool")
                              const callId =
                                typeof call.id === "string"
                                  ? call.id
                                  : undefined
                              const matchedChild = childSpans.find(
                                (child) =>
                                  (callId &&
                                    child.attrs?.toolCallId === callId) ||
                                  child.name === callName
                              )
                              return (
                                <div
                                  key={idx}
                                  className="flex flex-col gap-2 p-3"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs font-medium text-foreground">
                                      <WrenchIcon
                                        className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                                        aria-hidden="true"
                                      />
                                      <span className="truncate">
                                        {callName}
                                      </span>
                                    </div>
                                    {matchedChild && (
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="ghost"
                                        onClick={() =>
                                          onSelectSpan(matchedChild)
                                        }
                                      >
                                        <span>
                                          {formatDurationMs(
                                            matchedChild.durationMs
                                          )}
                                        </span>
                                        <ArrowUpRightIcon aria-hidden="true" />
                                      </Button>
                                    )}
                                  </div>
                                  <pre className="overflow-auto rounded-md bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap text-foreground">
                                    {JSON.stringify(
                                      call.arguments ?? {},
                                      null,
                                      2
                                    )}
                                  </pre>
                                </div>
                              )
                            })}
                          </div>
                        </section>
                      )}
                    </>
                  )}

                  {/* 工具节点概述：直接展示参数与结果 */}
                  {isTool && (
                    <>
                      {argsJson && (
                        <section className="flex flex-col gap-1.5">
                          <button
                            type="button"
                            onClick={() => setTab("args")}
                            className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <span>参数</span>
                            <ChevronRightIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          </button>
                          <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                            {formatPrettyJson(argsJson)}
                          </pre>
                        </section>
                      )}
                      {toolOutput !== null && (
                        <section className="flex flex-col gap-1.5">
                          <button
                            type="button"
                            onClick={() => setTab("result")}
                            className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <span>结果</span>
                            <ChevronRightIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          </button>
                          <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                            {toolOutput || "(空输出)"}
                          </pre>
                        </section>
                      )}
                    </>
                  )}

                  {/* 上下文与压缩节点概述 */}
                  {!isLlm && !isTool && (
                    <>
                      {toolSchemas.length > 0 && (
                        <section className="flex flex-col gap-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-muted-foreground">
                              已注入工具 ({toolSchemas.length})
                            </span>
                            {payload?.toolsBlobHash && (
                              <span className="font-mono text-muted-foreground">
                                #{payload.toolsBlobHash.slice(0, 8)}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {toolSchemas.map((tool, idx) => (
                              <Badge
                                key={idx}
                                variant="outline"
                                title={
                                  typeof tool.description === "string"
                                    ? tool.description
                                    : undefined
                                }
                                className="font-mono"
                              >
                                {String(tool.name ?? "unnamed")}
                              </Badge>
                            ))}
                          </div>
                        </section>
                      )}

                      {systemPromptText && (
                        <section className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setSystemExpanded((v) => !v)}
                              className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                            >
                              {systemExpanded ? (
                                <ChevronDownIcon
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              ) : (
                                <ChevronRightIcon
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              <span>
                                System Prompt ({systemPromptText.length} 字符)
                              </span>
                            </button>
                            {payload?.systemBlobHash && (
                              <span className="font-mono text-xs text-muted-foreground">
                                #{payload.systemBlobHash.slice(0, 8)}
                              </span>
                            )}
                          </div>
                          {systemExpanded && (
                            <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                              {systemPromptText}
                            </pre>
                          )}
                        </section>
                      )}

                      {!toolSchemas.length &&
                        !systemPromptText &&
                        span.summary && (
                          <p className="text-sm text-foreground">
                            {span.summary}
                          </p>
                        )}
                    </>
                  )}

                  {scalarAttrs.length > 0 && (
                    <>
                      <Separator />
                      <section className="flex flex-col gap-2">
                        <span className="text-xs font-medium text-muted-foreground">
                          属性
                        </span>
                        {scalarAttrs.map(([key, value]) => (
                          <div
                            key={key}
                            className="flex items-baseline justify-between gap-3 text-xs"
                          >
                            <span className="shrink-0 font-mono text-muted-foreground">
                              {key}
                            </span>
                            <span className="min-w-0 text-right font-mono break-all text-foreground">
                              {String(value)}
                            </span>
                          </div>
                        ))}
                      </section>
                    </>
                  )}

                  {/* 计时区块 */}
                  <Separator />
                  <section className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      计时
                    </span>
                    <MetaRow label="开始时间">
                      <span className="font-mono tabular-nums">
                        {formatDateTime(span.startedAt)}
                      </span>
                    </MetaRow>
                    {span.endedAt && (
                      <MetaRow label="结束时间">
                        <span className="font-mono tabular-nums">
                          {formatDateTime(span.endedAt)}
                        </span>
                      </MetaRow>
                    )}
                    <MetaRow label="时长">
                      <span className="font-mono tabular-nums">
                        {formatDurationMs(span.durationMs)}
                      </span>
                    </MetaRow>
                  </section>
                </TabsContent>

                <TabsContent value="prompt" className="flex flex-col gap-5">
                  {toolSchemas.length > 0 && (
                    <section className="flex flex-col gap-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-muted-foreground">
                          已注入工具 ({toolSchemas.length})
                        </span>
                        {payload?.toolsBlobHash && (
                          <span className="font-mono text-muted-foreground">
                            #{payload.toolsBlobHash.slice(0, 8)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {toolSchemas.map((tool, idx) => (
                          <Badge
                            key={idx}
                            variant="outline"
                            title={
                              typeof tool.description === "string"
                                ? tool.description
                                : undefined
                            }
                            className="font-mono"
                          >
                            {String(tool.name ?? "unnamed")}
                          </Badge>
                        ))}
                      </div>
                    </section>
                  )}

                  {systemPromptText && (
                    <section className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSystemExpanded((v) => !v)}
                          className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {systemExpanded ? (
                            <ChevronDownIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronRightIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            System Prompt ({systemPromptText.length} 字符)
                          </span>
                        </button>
                        {payload?.systemBlobHash && (
                          <span className="font-mono text-xs text-muted-foreground">
                            #{payload.systemBlobHash.slice(0, 8)}
                          </span>
                        )}
                      </div>
                      {systemExpanded && (
                        <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                          {systemPromptText}
                        </pre>
                      )}
                    </section>
                  )}

                  {(toolSchemas.length > 0 || systemPromptText) &&
                    messages.length > 0 && <Separator />}

                  {messages.length > 0 ? (
                    <section className="flex flex-col gap-3">
                      <span className="text-xs font-medium text-muted-foreground">
                        上下文消息 ({messages.length})
                      </span>
                      <div className="flex flex-col divide-y divide-border">
                        {messages.map((msg, idx) => {
                          const role =
                            typeof msg.role === "string" ? msg.role : "unknown"
                          const text =
                            typeof msg.content === "string"
                              ? msg.content
                              : JSON.stringify(msg.content, null, 2)
                          const isSummary = text.includes(
                            "<conversation_summary>"
                          )
                          const isMasked = text.includes("[tool output omitted")
                          const targetCompaction = compactionSpans[0]
                          return (
                            <div
                              key={idx}
                              className="flex flex-col gap-2 py-3 first:pt-0"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <Badge
                                    variant={
                                      role === "user"
                                        ? "primary-light"
                                        : role === "assistant"
                                          ? "info-light"
                                          : "outline"
                                    }
                                  >
                                    {role}
                                  </Badge>
                                  {isSummary && (
                                    <Badge variant="warning-light">
                                      摘要检查点
                                    </Badge>
                                  )}
                                  {isMasked && (
                                    <Badge variant="outline">已遮蔽输出</Badge>
                                  )}
                                </div>
                                {(isSummary || isMasked) &&
                                  targetCompaction && (
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="ghost"
                                      onClick={() =>
                                        onSelectSpan(targetCompaction)
                                      }
                                    >
                                      <span>跳转压缩节点</span>
                                      <ArrowUpRightIcon aria-hidden="true" />
                                    </Button>
                                  )}
                              </div>
                              <pre className="overflow-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                                {text}
                              </pre>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  ) : (
                    !toolSchemas.length &&
                    !systemPromptText && (
                      <p className="text-sm text-muted-foreground">
                        该步骤无额外输入 Prompt 载荷。
                      </p>
                    )
                  )}
                </TabsContent>

                <TabsContent value="args">
                  <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                    {argsJson ? formatPrettyJson(argsJson) : "(无调用参数)"}
                  </pre>
                </TabsContent>

                <TabsContent value="result">
                  <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                    {toolOutput ?? "(无执行输出)"}
                  </pre>
                </TabsContent>

                <TabsContent value="diff" className="flex flex-col gap-4">
                  <p className="text-xs text-muted-foreground">
                    对比 {span.name} 与上一轮 {previousLlmSpan?.name} 的输入前缀
                  </p>
                  {diffResult ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                        <Badge variant="success-light">
                          一致前缀 {diffResult.commonLines} 行
                        </Badge>
                        <Badge variant="info-light">
                          新增 {diffResult.addedLines.length} 行
                        </Badge>
                        {diffResult.removedLines.length > 0 && (
                          <Badge variant="destructive-light">
                            前序分叉 {diffResult.removedLines.length} 行
                          </Badge>
                        )}
                      </div>
                      {diffResult.removedLines.length > 0 && (
                        <pre className="overflow-auto rounded-md border border-destructive/25 bg-destructive/5 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                          {diffResult.removedLines
                            .map((l) => `- ${l}`)
                            .join("\n")}
                        </pre>
                      )}
                      <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                        {diffResult.addedLines
                          .map((l) => `+ ${l}`)
                          .join("\n") || "(无新增行)"}
                      </pre>
                    </>
                  ) : (
                    <Skeleton className="h-32 w-full" />
                  )}
                </TabsContent>

                <TabsContent value="raw">
                  <pre className="overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                    {JSON.stringify({ span, payload }, null, 2)}
                  </pre>
                </TabsContent>
              </>
            )}
          </div>
        </ScrollArea>
      </Tabs>
    </div>
  )
}

/** 格式化 JSON 字符串，解析失败时返回原文。 */
function formatPrettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}
