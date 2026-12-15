import { useLayoutEffect, useMemo, useRef, type RefObject } from "react"
import {
  ChevronRightIcon,
  DownloadIcon,
  RadioIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { RuleFilters } from "@/components/shared/rule-filters"
import type {
  FilterField,
  FilterQuery,
} from "@/components/reui/filters/filters-types"
import {
  TRACE_KIND,
  TRACE_LANE,
  TRACE_LEVEL,
  type TraceRunSummary,
  type TraceSpan,
} from "../types/trace"
import {
  buildTraceTreeRows,
  computeTraceTimeWindow,
  formatCost,
  formatDurationMs,
  formatPercent,
  formatTokenCount,
  resolveSpanDurationMs,
  spanAttentionBadge,
  spanCostTotal,
} from "../utils/trace-helpers"

/** 每级缩进 = 折叠按钮 16px + 间距 8px，使子步骤的折叠槽对齐父步骤的类型标签。 */
const TREE_INDENT_PX = 24
/** 引导线落在上一级折叠按钮的中线上。 */
const TREE_GUIDE_OFFSET_PX = 8

/**
 * 树形连接线：父步骤折叠按钮下方引出竖线，子步骤以 ├ / └ 拐角接入；
 * 更高层祖先仍有后续兄弟时，其竖线贯穿本行。线宽 1px，颜色取 border。
 */
function TreeConnectors({
  depth,
  isLastChild,
  ancestorHasNextSibling,
  opensChildren,
  hasToggle,
}: {
  depth: number
  isLastChild: boolean
  ancestorHasNextSibling: readonly boolean[]
  opensChildren: boolean
  hasToggle: boolean
}) {
  const column = (level: number) =>
    level * TREE_INDENT_PX + TREE_GUIDE_OFFSET_PX
  return (
    <>
      {/* Higher ancestors: column L continues while the ancestor one level below it has later siblings. */}
      {Array.from({ length: Math.max(depth - 1, 0) }, (_, level) =>
        ancestorHasNextSibling[level + 1] ? (
          <span
            key={level}
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-px bg-border"
            style={{ left: `${column(level)}px` }}
          />
        ) : null
      )}
      {depth > 0 && (
        <>
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute top-0 w-px bg-border",
              isLastChild ? "h-1/2" : "bottom-0"
            )}
            style={{ left: `${column(depth - 1)}px` }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 h-px bg-border"
            style={{
              left: `${column(depth - 1)}px`,
              // A leaf's elbow crosses its empty toggle slot and stops just before the kind tag.
              width: `${TREE_INDENT_PX - TREE_GUIDE_OFFSET_PX + (hasToggle ? 0 : TREE_INDENT_PX - TREE_GUIDE_OFFSET_PX)}px`,
            }}
          />
        </>
      )}
      {/* An expanded parent starts the line that its children's elbows join. */}
      {opensChildren && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-[calc(50%+0.5rem)] bottom-0 w-px bg-border"
          style={{ left: `${column(depth)}px` }}
        />
      )}
    </>
  )
}

/** 与项目内展开/切换过渡一致的缓动。 */
const REVEAL_EASING = "cubic-bezier(0.22,1,0.36,1)"
/** 超过该行数的变动只做整表淡入，避免长列表逐行动画。 */
const ROW_MOTION_LIMIT = 40

export type TraceSpanQuickFilter = "all" | "input" | "model" | "tool"

/** Span 类型中文短标签与浅色分类徽章样式（含暗色配对）。 */
export function getSpanKindTag(span: TraceSpan): {
  label: string
  className: string
} {
  switch (span.kind) {
    case TRACE_KIND.CONTEXT_ASSEMBLE:
      return {
        label: "上下文",
        className:
          "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
      }
    case TRACE_KIND.COMPACTION:
      return {
        label: "压缩",
        className:
          "bg-teal-500/12 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300",
      }
    case TRACE_KIND.LLM_CALL:
      return {
        label: "模型",
        className:
          "bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300",
      }
    case TRACE_KIND.TOOL_CALL:
      return {
        label: "工具",
        className:
          "bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300",
      }
    case TRACE_KIND.TOOL_APPROVAL:
      return {
        label: "审批",
        className:
          "bg-orange-500/15 text-orange-700 dark:bg-orange-400/15 dark:text-orange-300",
      }
    case TRACE_KIND.RUN:
      return {
        label: "Run",
        className:
          "bg-slate-500/12 text-slate-700 dark:bg-slate-400/15 dark:text-slate-300",
      }
    case TRACE_KIND.PLAN_STEP:
      return {
        label: "计划",
        className:
          "bg-teal-500/12 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300",
      }
    case TRACE_KIND.EVENT:
      return {
        label: "事件",
        className:
          "bg-rose-500/12 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300",
      }
    default:
      return {
        label: "流程",
        className:
          "bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
      }
  }
}

const SWIMLANE_ROWS = [
  {
    id: "input",
    label: "输入",
    lanes: [TRACE_LANE.INPUT, TRACE_LANE.CONTROL] as readonly string[],
    tickClass: "bg-emerald-500/75 dark:bg-emerald-400/75",
  },
  {
    id: "model",
    label: "模型",
    lanes: [TRACE_LANE.MODEL] as readonly string[],
    tickClass: "bg-violet-500/80 dark:bg-violet-400/80",
  },
  {
    id: "tool",
    label: "工具",
    lanes: [TRACE_LANE.TOOL] as readonly string[],
    tickClass: "bg-amber-500/85 dark:bg-amber-400/85",
  },
] as const

interface TraceTimelineStripProps {
  allSpans: readonly TraceSpan[]
  activeRun: TraceRunSummary | null
  filterFields: FilterField[]
  filterQuery: FilterQuery
  onFilterQueryChange: (query: FilterQuery) => void
  selectedSpanId: string | null
  nowMs: number
  searchQuery: string
  onSearchQueryChange: (q: string) => void
  quickFilter: TraceSpanQuickFilter
  onQuickFilterChange: (filter: TraceSpanQuickFilter) => void
  onSelectSpan: (span: TraceSpan) => void
  followLive: boolean
  onToggleFollowLive: () => void
  onRefresh: () => void
  onExport: () => void
  searchInputRef?: RefObject<HTMLInputElement | null>
}

/**
 * 顶部紧凑工具栏 + 三泳道宏观时间总览条（输入 / 模型 / 工具）：
 * 纵览整次会话的调用节奏，点击任意刻度即可直接定位到对应步骤。
 */
export function TraceTimelineStrip({
  allSpans,
  activeRun,
  filterFields,
  filterQuery,
  onFilterQueryChange,
  selectedSpanId,
  nowMs,
  searchQuery,
  onSearchQueryChange,
  quickFilter,
  onQuickFilterChange,
  onSelectSpan,
  followLive,
  onToggleFollowLive,
  onRefresh,
  onExport,
  searchInputRef,
}: TraceTimelineStripProps) {
  const counts = useMemo(() => {
    let input = 0
    let model = 0
    let tool = 0
    for (const s of allSpans) {
      // The run root mirrors the run status; its steps carry the actual levels.
      if (s.kind === TRACE_KIND.RUN) continue
      if (s.lane === TRACE_LANE.INPUT || s.lane === TRACE_LANE.CONTROL) input++
      if (s.kind === TRACE_KIND.LLM_CALL) model++
      if (
        s.kind === TRACE_KIND.TOOL_CALL ||
        s.kind === TRACE_KIND.TOOL_APPROVAL
      ) {
        tool++
      }
    }
    return { total: allSpans.length, input, model, tool }
  }, [allSpans])

  const timeWindow = useMemo(
    () => computeTraceTimeWindow(allSpans, nowMs),
    [allSpans, nowMs]
  )

  const runTokens = activeRun?.usage
    ? (activeRun.usage.inputTokens ?? 0) +
      (activeRun.usage.cacheReadTokens ?? 0) +
      (activeRun.usage.outputTokens ?? 0)
    : 0

  const filterChips: {
    id: TraceSpanQuickFilter
    label: string
    count: number
  }[] = [
    { id: "all", label: "全部", count: counts.total },
    ...(counts.input > 0
      ? [{ id: "input" as const, label: "输入", count: counts.input }]
      : []),
    ...(counts.model > 0
      ? [{ id: "model" as const, label: "模型", count: counts.model }]
      : []),
    ...(counts.tool > 0
      ? [{ id: "tool" as const, label: "工具", count: counts.tool }]
      : []),
  ]
  return (
    <div className="flex shrink-0 flex-col border-b border-border bg-background">
      {/* 第一行：筛选项 + 搜索与操作。上 10px、下 6px 与会话侧栏搜索框同一中线（agent-sidebar .header），搜索框用默认 32px 高 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 pt-2.5 pb-1.5">
        <RuleFilters
          fields={filterFields}
          query={filterQuery}
          onQueryChange={onFilterQueryChange}
          labels={{
            filtersLabel: "步骤规则",
            builderEmpty: "全部步骤",
            showRecords: "筛选步骤",
          }}
        />
        <Separator orientation="vertical" className="my-auto h-4" />

        <div
          role="group"
          aria-label="按步骤类型筛选"
          className="flex flex-wrap items-center gap-1"
        >
          {filterChips.map((chip) => {
            const active = quickFilter === chip.id
            return (
              <Button
                key={chip.id}
                type="button"
                size="xs"
                variant={active ? "secondary" : "ghost"}
                onClick={() => onQuickFilterChange(chip.id)}
                className="tabular-nums"
              >
                <span>{chip.label}</span>
                <span className="text-muted-foreground">{chip.count}</span>
              </Button>
            )
          })}
        </div>

        <div className="hidden items-center gap-1.5 text-xs text-muted-foreground tabular-nums md:flex">
          <Separator orientation="vertical" className="my-auto h-3.5" />
          <span>
            {formatDurationMs(activeRun?.durationMs ?? timeWindow.totalMs)}
          </span>
          {runTokens > 0 && (
            <>
              <span
                aria-hidden="true"
                className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
              />
              <span>{formatTokenCount(runTokens)} tok</span>
            </>
          )}
          {(activeRun?.costTotal ?? 0) > 0 && (
            <>
              <span
                aria-hidden="true"
                className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
              />
              <span>{formatCost(activeRun?.costTotal ?? 0)}</span>
            </>
          )}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <div className="relative w-44 sm:w-52">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="搜索 ( / )"
              aria-label="搜索追踪步骤"
              className="pr-7 pl-8"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => onSearchQueryChange("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
              >
                <XIcon className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <Button
            type="button"
            variant={followLive ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={followLive ? "关闭实时跟随" : "开启实时跟随"}
            aria-pressed={followLive}
            title={followLive ? "实时跟随中" : "实时跟随"}
            onClick={onToggleFollowLive}
          >
            <RadioIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="刷新轨迹"
            title="刷新"
            onClick={onRefresh}
          >
            <RefreshCwIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="导出 Trace JSON"
            title="导出 JSON"
            onClick={onExport}
          >
            <DownloadIcon aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* 第二行：三泳道紧凑宏观刻度总览 */}
      {allSpans.length > 0 && (
        <div
          className="flex flex-col gap-0.5 px-3 py-1.5"
          aria-label="执行泳道总览"
        >
          {SWIMLANE_ROWS.map((laneRow) => {
            return (
              <div key={laneRow.id} className="flex items-center gap-2">
                <span className="w-8 shrink-0 text-right text-xs text-muted-foreground">
                  {laneRow.label}
                </span>
                <div className="relative h-3 flex-1 rounded-xs bg-muted/40">
                  {allSpans.map((span, idx) => {
                    if (
                      span.kind === TRACE_KIND.RUN ||
                      !laneRow.lanes.includes(span.lane)
                    )
                      return null
                    const isSelected = span.id === selectedSpanId
                    const isError = span.level === TRACE_LEVEL.ERROR
                    // 结合顺序与时间位置：保证极短步骤也能清晰分离并可点击
                    const seqPct =
                      allSpans.length <= 1 ? 0 : (idx / allSpans.length) * 100
                    const widthPct = Math.max(
                      1.2,
                      Math.min(
                        100 - seqPct,
                        (1 / Math.max(allSpans.length, 1)) * 88
                      )
                    )
                    const dur = resolveSpanDurationMs(span, nowMs)
                    return (
                      <button
                        key={span.id}
                        type="button"
                        title={`${span.name} · ${formatDurationMs(dur)}`}
                        aria-label={`定位到 ${span.name}`}
                        onClick={() => onSelectSpan(span)}
                        className={cn(
                          "absolute inset-y-0.5 min-w-[4px] rounded-[2px] transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring",
                          isError ? "bg-destructive" : laneRow.tickClass,
                          isSelected
                            ? "z-10 ring-1 ring-foreground ring-offset-1 ring-offset-background"
                            : "opacity-80 hover:opacity-100"
                        )}
                        style={{
                          left: `${seqPct}%`,
                          width: `${widthPct}%`,
                        }}
                      />
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

interface TraceFlowListProps {
  spans: readonly TraceSpan[]
  allSpans: readonly TraceSpan[]
  runs: readonly TraceRunSummary[]
  nowMs: number
  selectedSpanId: string | null
  causalIds: ReadonlySet<string>
  collapsedIds: ReadonlySet<string>
  onToggleCollapse: (spanId: string) => void
  onSelectSpan: (span: TraceSpan) => void
  onHoverSpan?: (span: TraceSpan) => void
  onResetFilters: () => void
}

/**
 * 单行紧凑执行轨迹列表（参考 DeepSeek Harness 风格）：
 * 左侧轮次槽 + 紧凑类型标签 + 单行内容摘要 + 右侧耗时，点击行直接在右侧详情栏展示。
 */
export function TraceFlowList({
  spans,
  allSpans,
  runs,
  nowMs,
  selectedSpanId,
  causalIds,
  collapsedIds,
  onToggleCollapse,
  onSelectSpan,
  onHoverSpan,
  onResetFilters,
}: TraceFlowListProps) {
  const timeWindow = useMemo(
    () => computeTraceTimeWindow(allSpans, nowMs),
    [allSpans, nowMs]
  )

  const rows = useMemo(
    () => buildTraceTreeRows(spans, collapsedIds, timeWindow.startMs, nowMs),
    [spans, collapsedIds, timeWindow.startMs, nowMs]
  )

  const runIndexMap = useMemo(() => {
    const map = new Map<string, { index: number; run: TraceRunSummary }>()
    runs.forEach((run, idx) => map.set(run.id, { index: idx + 1, run }))
    return map
  }, [runs])

  const listRef = useRef<HTMLDivElement>(null)
  const rowTops = useRef<Map<string, number> | null>(null)
  // FLIP: after expand, collapse, filter or live updates, rows that moved slide from their old
  // offset and new rows fade in. Positions are read after layout so nothing flashes in between.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) {
      rowTops.current = null
      return
    }
    const items = [...list.querySelectorAll<HTMLElement>("[data-row-id]")]
    const next = new Map(
      items.map((el) => [el.dataset.rowId ?? "", el.offsetTop])
    )
    const previous = rowTops.current
    rowTops.current = next
    if (!previous) return
    const entering: HTMLElement[] = []
    const moving: [HTMLElement, number][] = []
    for (const el of items) {
      const before = previous.get(el.dataset.rowId ?? "")
      const after = next.get(el.dataset.rowId ?? "") ?? 0
      if (before === undefined) entering.push(el)
      else if (before !== after) moving.push([el, before - after])
    }
    if (entering.length === 0 && moving.length === 0) return
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches
    const timing = reduceMotion
      ? { duration: 150, easing: REVEAL_EASING }
      : { duration: 200, easing: REVEAL_EASING }
    // Large rewrites (filter swaps) and reduced motion get one list-wide fade instead of per-row motion.
    if (reduceMotion || entering.length + moving.length > ROW_MOTION_LIMIT) {
      list.animate([{ opacity: 0.4 }, { opacity: 1 }], timing)
      return
    }
    for (const el of entering) {
      el.animate(
        [
          { opacity: 0, transform: "translateY(-4px)" },
          { opacity: 1, transform: "none" },
        ],
        timing
      )
    }
    for (const [el, offset] of moving) {
      el.animate(
        [{ transform: `translateY(${offset}px)` }, { transform: "none" }],
        timing
      )
    }
  }, [rows])

  if (rows.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-background p-6 text-center">
        <p className="text-sm font-medium text-foreground">
          没有匹配的执行步骤
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onResetFilters}
        >
          重置筛选
        </Button>
      </div>
    )
  }

  return (
    <ScrollArea className="h-full min-h-0 flex-1 bg-background">
      <div
        ref={listRef}
        role="list"
        aria-label="执行轨迹步骤列表"
        className="flex flex-col py-1.5"
      >
        {rows.map((row, rowIdx) => {
          const {
            span,
            depth,
            hasChildren,
            childCount,
            liveDurationMs,
            isLastChild,
            ancestorHasNextSibling,
          } = row
          const isSelected = span.id === selectedSpanId
          const isCausal =
            Boolean(selectedSpanId) && !isSelected && causalIds.has(span.id)
          const isCollapsed = collapsedIds.has(span.id)
          const isError = span.level === TRACE_LEVEL.ERROR
          const attention = spanAttentionBadge(span)

          const runNum = runIndexMap.get(span.runId)?.index ?? 1
          const groupKey = `${span.runId}-${span.turnIndex > 0 ? span.turnIndex : 0}`
          const prevSpan = rowIdx > 0 ? rows[rowIdx - 1]?.span : null
          const prevGroupKey = prevSpan
            ? `${prevSpan.runId}-${prevSpan.turnIndex > 0 ? prevSpan.turnIndex : 0}`
            : ""
          // Turn labels mark the run's direct steps (depth 1 under the root, depth 0 when the root is filtered out).
          const isGroupStart = groupKey !== prevGroupKey && depth <= 1

          const kindTag = getSpanKindTag(span)
          const attrs = span.attrs ?? {}
          const usage =
            attrs.usage && typeof attrs.usage === "object"
              ? (attrs.usage as Record<string, number>)
              : null
          const cacheHitRate =
            typeof attrs.cacheHitRate === "number" ? attrs.cacheHitRate : null

          const cost =
            span.kind === TRACE_KIND.RUN
              ? (runIndexMap.get(span.runId)?.run.costTotal ?? 0)
              : spanCostTotal(span)
          const detailPreview = [
            span.summary,
            usage && span.kind !== TRACE_KIND.RUN
              ? `${formatTokenCount(usage.inputTokens ?? 0)}→${formatTokenCount(usage.outputTokens ?? 0)}`
              : null,
            cacheHitRate !== null && cacheHitRate > 0
              ? `缓存 ${formatPercent(cacheHitRate)}`
              : null,
            cost > 0 ? formatCost(cost) : null,
          ]
            .filter(Boolean)
            .join(" · ")

          return (
            <div
              key={span.id}
              data-row-id={span.id}
              role="listitem"
              className={cn(
                "group relative flex items-center gap-2 pr-3 pl-2 transition-colors",
                isSelected
                  ? "bg-muted dark:bg-muted/60"
                  : isCausal
                    ? "bg-muted/35 hover:bg-muted/55"
                    : "hover:bg-muted/40"
              )}
            >
              {/* 选中态左边缘细线 */}
              {isSelected && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-0.5 bg-foreground"
                />
              )}

              {/* 左侧轮次槽：固定宽度、不换行，三位数轮次也保持单行 */}
              <div className="flex w-16 shrink-0 items-center justify-center">
                {isGroupStart ? (
                  <span className="rounded-sm bg-sky-500/10 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-sky-700 tabular-nums dark:bg-sky-400/15 dark:text-sky-300">
                    {span.turnIndex > 0
                      ? `第${span.turnIndex}轮`
                      : `R${runNum}`}
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-full",
                      isSelected ? "bg-foreground" : "bg-muted-foreground/35"
                    )}
                  />
                )}
              </div>

              {/* 树层级：每级缩进一个折叠槽宽度，并画出各级引导线 */}
              <div
                className="relative flex min-w-0 flex-1 items-center gap-2 py-1.5"
                style={{ paddingLeft: `${depth * TREE_INDENT_PX}px` }}
              >
                <TreeConnectors
                  depth={depth}
                  isLastChild={isLastChild}
                  ancestorHasNextSibling={ancestorHasNextSibling}
                  // The run row is a group header: its steps are drawn flat, so it starts no line.
                  opensChildren={hasChildren && !isCollapsed}
                  hasToggle={hasChildren}
                />
                {hasChildren ? (
                  <button
                    type="button"
                    aria-label={isCollapsed ? "展开子步骤" : "收起子步骤"}
                    aria-expanded={!isCollapsed}
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleCollapse(span.id)
                    }}
                    className="flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <ChevronRightIcon
                      className={cn(
                        "size-3.5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                        !isCollapsed && "rotate-90"
                      )}
                      aria-hidden="true"
                    />
                  </button>
                ) : (
                  // Leaf rows keep the chevron slot so a child's tag sits one level right of its parent's.
                  <span aria-hidden="true" className="size-4 shrink-0" />
                )}

                <button
                  type="button"
                  aria-current={isSelected ? "location" : undefined}
                  onClick={() => onSelectSpan(span)}
                  onMouseEnter={() => onHoverSpan?.(span)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                >
                  {/* 紧凑统一宽度类型标签 */}
                  <span
                    className={cn(
                      "inline-flex w-12 shrink-0 items-center justify-center rounded-sm px-1 py-0.5 text-xs font-medium",
                      isError
                        ? "bg-destructive/12 text-destructive"
                        : kindTag.className
                    )}
                  >
                    {kindTag.label}
                  </span>

                  {/* 单行名称 + 摘要预览 */}
                  <span className="shrink-0 text-sm font-medium text-foreground">
                    {span.name}
                  </span>

                  {detailPreview && (
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
                      {detailPreview}
                    </span>
                  )}

                  {!detailPreview && <span className="flex-1" />}

                  {hasChildren && isCollapsed && (
                    <Badge variant="outline">{childCount}</Badge>
                  )}
                  {attention && (
                    <Badge variant={attention.variant}>{attention.label}</Badge>
                  )}

                  <span
                    className={cn(
                      "shrink-0 font-mono text-xs tabular-nums",
                      isSelected
                        ? "font-medium text-foreground"
                        : "text-muted-foreground"
                    )}
                  >
                    {formatDurationMs(liveDurationMs)}
                  </span>
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </ScrollArea>
  )
}
