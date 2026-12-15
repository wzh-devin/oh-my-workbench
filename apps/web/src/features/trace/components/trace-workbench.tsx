import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useNavigate } from "react-router"
import { cn } from "cn"
import {
  ArrowLeftIcon,
  GitBranchIcon,
  ListTreeIcon,
  MessageSquareIcon,
} from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { createFilterQuery } from "@/components/reui/filters/filters-query"
import type { FilterQuery } from "@/components/reui/filters/filters-types"
import { traceApi } from "../api/trace-api"
import {
  TRACE_KIND,
  TRACE_LANE,
  TRACE_STATUS,
  type TraceScore,
  type TraceSession,
  type TraceSpan,
} from "../types/trace"
import {
  computeCausalSpanIds,
  formatDurationMs,
  traceStatusBadgeVariant,
} from "../utils/trace-helpers"
import {
  filterTraceSpans,
  latestRunQuery,
  traceFilterFields,
} from "../utils/trace-filters"
import { TraceFlowCanvas } from "./trace-flow-canvas"
import {
  TraceFlowList,
  TraceTimelineStrip,
  type TraceSpanQuickFilter,
} from "./trace-flow-list"
import { TraceInspector } from "./trace-inspector"

export type TraceViewMode = "trace" | "graph"

interface TraceWorkbenchProps {
  sessionId: string
  /** 嵌入单个会话内部时隐藏独立顶栏，由会话顶部的「对话 / 轨迹 / 拓扑」切换控制。 */
  embedded?: boolean
  /** 外部受控视图模式（嵌入会话时使用）。 */
  viewMode?: TraceViewMode
  /** 嵌入会话时点击「前往对话」的回调。 */
  onSwitchToChat?: () => void
}

const NARROW_QUERY = "(max-width: 1023px)"

function subscribeNarrow(onChange: () => void) {
  const query = window.matchMedia(NARROW_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

/** 检测当前视口是否窄于 lg（1024px），仅窄屏使用 Sheet 承载详情面板。 */
function useIsNarrow() {
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false
  )
}

/** 优先自动选中最有信息量的节点（首个 LLM 调用，否则最后一个节点）。 */
function pickDefaultSpanId(spans: readonly TraceSpan[]): string | null {
  if (spans.length === 0) return null
  const firstLlm = spans.find((s) => s.kind === TRACE_KIND.LLM_CALL)
  return firstLlm?.id ?? spans[spans.length - 1]?.id ?? null
}

/**
 * 单会话 Agent Trace 工作台：
 * - 顶部全宽三泳道宏观时间条 + 紧凑筛选栏
 * - 主区采用左紧凑执行列表 + 右结构化详情面板双栏；关闭右侧面板时列表自动铺满
 * - 拓扑模式支持自由拖动节点排布
 */
export function TraceWorkbench({
  sessionId,
  embedded = false,
  viewMode: controlledViewMode,
  onSwitchToChat,
}: TraceWorkbenchProps) {
  const navigate = useNavigate()
  const isNarrow = useIsNarrow()
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [session, setSession] = useState<TraceSession | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [internalViewMode, setInternalViewMode] =
    useState<TraceViewMode>("trace")
  const viewMode = controlledViewMode ?? internalViewMode

  // 规则查询在首次加载会话后才初始化为“最近一轮”。
  const [filterQuery, setFilterQuery] = useState<FilterQuery | null>(null)
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null)
  const [canvasFullscreen, setCanvasFullscreen] = useState(false)
  // Fullscreen belongs to the topology canvas; leaving that view leaves fullscreen too.
  const fullscreen = canvasFullscreen && viewMode === "graph"
  const rootRef = useRef<HTMLDivElement>(null)

  // While fullscreen, everything already on the page outside the workbench is made inert, so Tab
  // cannot reach controls hidden under the layer. Popovers opened later portal in as new nodes and
  // stay interactive.
  useEffect(() => {
    const root = rootRef.current
    if (!fullscreen || !root) return
    const inerted: HTMLElement[] = []
    for (
      let node: HTMLElement | null = root;
      node && node !== document.body;
      node = node.parentElement
    ) {
      for (const sibling of node.parentElement?.children ?? []) {
        if (
          sibling !== node &&
          sibling instanceof HTMLElement &&
          !sibling.inert
        ) {
          sibling.inert = true
          inerted.push(sibling)
        }
      }
    }
    root.focus()
    return () => inerted.forEach((element) => (element.inert = false))
  }, [fullscreen])
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [searchQuery, setSearchQuery] = useState("")
  const [quickFilter, setQuickFilter] = useState<TraceSpanQuickFilter>("all")
  const [followLive, setFollowLive] = useState(false)
  // Running spans need a wall-clock tick to display elapsed duration in real time.
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [inspectorWidth, setInspectorWidth] = useState(460)
  const resizingRef = useRef(false)

  const applySessionData = useCallback((data: TraceSession) => {
    setSession(data)
    const initialQuery = latestRunQuery(data.runs)
    setFilterQuery((prev) => prev ?? initialQuery)
    setSelectedSpanId((prev) => {
      if (prev && data.spans.some((s) => s.id === prev)) return prev
      return pickDefaultSpanId(filterTraceSpans(data.spans, initialQuery))
    })
  }, [])

  const loadSession = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await traceApi.getSession(sessionId)
      applySessionData(data)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "加载会话轨迹失败")
    } finally {
      setLoading(false)
    }
  }, [sessionId, applySessionData])

  useEffect(() => {
    const controller = new AbortController()
    traceApi
      .getSession(sessionId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        applySessionData(data)
        setError(null)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : "加载会话轨迹失败")
        setLoading(false)
      })
    return () => controller.abort()
  }, [sessionId, applySessionData])

  useEffect(() => {
    const unsubscribe = traceApi.subscribeSession(sessionId, (incoming) => {
      setSession((prev) => {
        if (!prev) return prev
        const idx = prev.spans.findIndex((s) => s.id === incoming.id)
        const nextSpans =
          idx >= 0
            ? prev.spans.map((s, i) => (i === idx ? incoming : s))
            : [...prev.spans, incoming]
        return { ...prev, spans: nextSpans }
      })
      if (followLive) {
        setSelectedSpanId(incoming.id)
      }
    })
    return unsubscribe
  }, [sessionId, followLive])

  const hasRunningSpan = useMemo(
    () =>
      Boolean(session?.spans.some((s) => s.status === TRACE_STATUS.RUNNING)),
    [session]
  )
  useEffect(() => {
    if (!hasRunningSpan) return
    // Periodic wall-clock tick while an active span is still executing.
    const timer = window.setInterval(() => setNowMs(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [hasRunningSpan])

  const allSpans = useMemo(() => session?.spans ?? [], [session])

  const filterFields = useMemo(
    () => traceFilterFields(session?.runs ?? [], allSpans),
    [session, allSpans]
  )

  // Spans that pass the rule query; the timeline, counts and list all read this scope.
  const runSpans = useMemo(
    () => (filterQuery ? filterTraceSpans(allSpans, filterQuery) : allSpans),
    [allSpans, filterQuery]
  )

  // Header totals describe one run only when the rules narrow the view to a single run.
  const activeRun = useMemo(() => {
    const runIds = new Set(runSpans.map((s) => s.runId))
    if (!session || runIds.size !== 1) return null
    const [runId] = runIds
    return session.runs.find((r) => r.id === runId) ?? null
  }, [session, runSpans])

  const filteredSpans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return runSpans.filter((span) => {
      if (
        quickFilter === "input" &&
        span.lane !== TRACE_LANE.INPUT &&
        span.lane !== TRACE_LANE.CONTROL
      ) {
        return false
      }
      if (quickFilter === "model" && span.kind !== TRACE_KIND.LLM_CALL) {
        return false
      }
      if (
        quickFilter === "tool" &&
        span.kind !== TRACE_KIND.TOOL_CALL &&
        span.kind !== TRACE_KIND.TOOL_APPROVAL
      ) {
        return false
      }
      if (!q) return true
      return (
        span.name.toLowerCase().includes(q) ||
        span.kind.toLowerCase().includes(q) ||
        span.summary.toLowerCase().includes(q)
      )
    })
  }, [runSpans, searchQuery, quickFilter])

  // Relations (parent, children, previous turn) resolve against the whole session, not the filtered scope.
  const selectedSpan = useMemo(
    () => allSpans.find((s) => s.id === selectedSpanId) ?? null,
    [allSpans, selectedSpanId]
  )

  const selectedIndex = useMemo(
    () => filteredSpans.findIndex((s) => s.id === selectedSpanId),
    [filteredSpans, selectedSpanId]
  )

  const causalIds = useMemo(
    () => computeCausalSpanIds(selectedSpan, allSpans),
    [selectedSpan, allSpans]
  )

  const childSpans = useMemo(() => {
    if (!selectedSpan) return []
    return allSpans.filter((s) => s.parentSpanId === selectedSpan.id)
  }, [selectedSpan, allSpans])

  const parentSpan = useMemo(() => {
    if (!selectedSpan?.parentSpanId) return null
    return allSpans.find((s) => s.id === selectedSpan.parentSpanId) ?? null
  }, [selectedSpan, allSpans])

  const previousLlmSpan = useMemo(() => {
    if (!selectedSpan || selectedSpan.kind !== TRACE_KIND.LLM_CALL) return null
    const llmSpans = allSpans.filter(
      (s) => s.runId === selectedSpan.runId && s.kind === TRACE_KIND.LLM_CALL
    )
    const idx = llmSpans.findIndex((s) => s.id === selectedSpan.id)
    return idx > 0 ? llmSpans[idx - 1] : null
  }, [selectedSpan, allSpans])

  const compactionSpans = useMemo(
    () => runSpans.filter((s) => s.kind === TRACE_KIND.COMPACTION),
    [runSpans]
  )

  useEffect(() => {
    if (!selectedSpanId) return
    const idx = filteredSpans.findIndex((s) => s.id === selectedSpanId)
    if (idx < 0) return
    const prev = filteredSpans[idx - 1]
    const next = filteredSpans[idx + 1]
    if (prev?.hasPayload) traceApi.prefetchSpanPayload(prev.id)
    if (next?.hasPayload) traceApi.prefetchSpanPayload(next.id)
  }, [selectedSpanId, filteredSpans])

  const stepToIndex = useCallback(
    (nextIndex: number) => {
      const target = filteredSpans[nextIndex]
      if (!target) return
      setFollowLive(false)
      setSelectedSpanId(target.id)
    },
    [filteredSpans]
  )

  /** 评分保存后替换同一目标与评分名的旧评分。 */
  const handleScoreSaved = useCallback((score: TraceScore) => {
    setSession((prev) =>
      prev
        ? {
            ...prev,
            scores: [
              ...prev.scores.filter((item) => item.id !== score.id),
              score,
            ],
          }
        : prev
    )
  }, [])

  /** 评分删除后从会话中移除。 */
  const handleScoreDeleted = useCallback((id: string) => {
    setSession((prev) =>
      prev
        ? { ...prev, scores: prev.scores.filter((item) => item.id !== id) }
        : prev
    )
  }, [])

  /** 应用新的规则查询；当前选中的步骤不再命中时改选新范围内的默认步骤。 */
  const handleFilterQueryChange = useCallback(
    (next: FilterQuery) => {
      setFilterQuery(next)
      const scoped = filterTraceSpans(allSpans, next)
      setSelectedSpanId((prev) =>
        prev && scoped.some((s) => s.id === prev)
          ? prev
          : pickDefaultSpanId(scoped)
      )
    },
    [allSpans]
  )

  const handleToggleCollapse = useCallback((spanId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(spanId)) next.delete(spanId)
      else next.add(spanId)
      return next
    })
  }, [])

  // 键盘导航：J/K 或上下方向键切换步骤，/ 聚焦搜索，Esc 关闭详情栏
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable
      if (e.key === "/" && !isInput) {
        e.preventDefault()
        searchInputRef.current?.focus()
        return
      }
      if (isInput) {
        if (e.key === "Escape") target?.blur()
        return
      }
      // Esc closes the details drawer first, then leaves fullscreen.
      if (e.key === "Escape") {
        if (selectedSpanId) setSelectedSpanId(null)
        else setCanvasFullscreen(false)
        return
      }
      if (
        (e.key === "j" || e.key === "ArrowDown") &&
        filteredSpans.length > 0
      ) {
        e.preventDefault()
        const nextIdx =
          selectedIndex < 0
            ? 0
            : Math.min(filteredSpans.length - 1, selectedIndex + 1)
        stepToIndex(nextIdx)
        return
      }
      if ((e.key === "k" || e.key === "ArrowUp") && filteredSpans.length > 0) {
        e.preventDefault()
        const prevIdx = Math.max(0, selectedIndex <= 0 ? 0 : selectedIndex - 1)
        stepToIndex(prevIdx)
        return
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [filteredSpans.length, selectedIndex, selectedSpanId, stepToIndex])

  const handleSelectSpan = useCallback((span: TraceSpan) => {
    setFollowLive(false)
    setSelectedSpanId(span.id)
  }, [])

  const handleHoverSpan = useCallback((span: TraceSpan) => {
    if (span.hasPayload) traceApi.prefetchSpanPayload(span.id)
  }, [])

  const handleExport = () => {
    if (!session) return
    const blob = new Blob([JSON.stringify(session, null, 2)], {
      type: "application/json",
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `trace-session-${session.sessionId}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const startResizeInspector = (e: React.PointerEvent) => {
    e.preventDefault()
    resizingRef.current = true
    const startX = e.clientX
    const startW = inspectorWidth
    const onMove = (ev: PointerEvent) => {
      if (!resizingRef.current) return
      const next = Math.min(720, Math.max(340, startW + (startX - ev.clientX)))
      setInspectorWidth(next)
    }
    const onUp = () => {
      resizingRef.current = false
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  const goToChat = () => {
    if (onSwitchToChat) {
      onSwitchToChat()
    } else {
      navigate(`/agent/chat/${sessionId}`)
    }
  }

  if (loading && !session) {
    return (
      <div
        className="flex h-full min-h-0 flex-col bg-background"
        role="status"
        aria-live="polite"
      >
        <div className="flex flex-col gap-2 border-b border-border px-4 py-3">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-10 w-full" />
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex flex-1 flex-col gap-2 border-r border-border p-4">
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-3/4" />
          </div>
          <div className="hidden w-[460px] flex-col gap-4 p-4 lg:flex">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        </div>
      </div>
    )
  }

  if (error && !session) {
    return (
      <div className="flex h-full items-center justify-center bg-background p-6">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>无法加载会话轨迹</EmptyTitle>
            <EmptyDescription>{error}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={goToChat}
              >
                返回对话
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void loadSession()}
              >
                重试
              </Button>
            </div>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  const singleRun =
    session && session.runs.length === 1 ? session.runs[0] : null

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role={fullscreen ? "dialog" : undefined}
      aria-modal={fullscreen || undefined}
      aria-label={fullscreen ? "全屏执行拓扑" : undefined}
      className={cn(
        "flex min-h-0 flex-col bg-background outline-none",
        // A fixed layer rather than Dialog or the Fullscreen API: Dialog would remount the canvas and
        // drop dragged positions, and the Fullscreen API hides popovers portaled to <body>.
        fullscreen
          ? "fixed inset-0 z-50 animate-in duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
          : "h-full"
      )}
    >
      {/* 独立路由模式才显示顶部会话标题栏；嵌入会话时由会话顶部的「对话 / 轨迹 / 拓扑」控制 */}
      {!embedded && (
        <header className="flex items-center gap-2 border-b border-border bg-background px-3 py-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="返回对话"
            onClick={goToChat}
          >
            <ArrowLeftIcon aria-hidden="true" />
          </Button>

          <h1 className="max-w-52 truncate text-sm font-semibold tracking-tight text-foreground">
            {session?.sessionTitle || `会话 #${sessionId}`}
          </h1>

          {singleRun && (
            <>
              <Separator orientation="vertical" className="my-auto h-4" />
              <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                <Badge variant={traceStatusBadgeVariant(singleRun.status)}>
                  {singleRun.status}
                </Badge>
                <span>{formatDurationMs(singleRun.durationMs)}</span>
              </div>
            </>
          )}

          <div className="ml-auto flex items-center gap-1.5">
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[viewMode]}
              onValueChange={(values) => {
                const next = values[0]
                if (next === "trace" || next === "graph") {
                  setInternalViewMode(next)
                }
              }}
              aria-label="切换轨迹视图"
            >
              <ToggleGroupItem value="trace" aria-label="执行轨迹列表">
                <ListTreeIcon aria-hidden="true" />
                <span>轨迹</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="graph" aria-label="执行拓扑画板">
                <GitBranchIcon aria-hidden="true" />
                <span>拓扑</span>
              </ToggleGroupItem>
            </ToggleGroup>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="回到对话"
              title="回到对话"
              onClick={goToChat}
            >
              <MessageSquareIcon aria-hidden="true" />
            </Button>
          </div>
        </header>
      )}

      {/* 顶部筛选栏 + 三泳道宏观总览条（在有步骤时展示） */}
      {allSpans.length > 0 && (
        <TraceTimelineStrip
          allSpans={runSpans}
          activeRun={activeRun}
          filterFields={filterFields}
          filterQuery={filterQuery ?? createFilterQuery()}
          onFilterQueryChange={handleFilterQueryChange}
          selectedSpanId={selectedSpanId}
          nowMs={nowMs}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          quickFilter={quickFilter}
          onQuickFilterChange={setQuickFilter}
          onSelectSpan={handleSelectSpan}
          followLive={followLive}
          onToggleFollowLive={() => setFollowLive((v) => !v)}
          onRefresh={() => void loadSession()}
          onExport={handleExport}
          searchInputRef={searchInputRef}
        />
      )}

      {/* 主工作区：左列表/拓扑 + 右详情面板（严格单份渲染，桌面端绝不弹出侧边抽屉） */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {allSpans.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>暂无追踪步骤</EmptyTitle>
              <EmptyDescription>
                发送一条新消息后，这里会记录完整的执行过程与模型耗时。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={goToChat}
              >
                返回对话
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <>
            {/* Keyed by view so switching 轨迹 / 拓扑 replays the shared fade. */}
            <div
              key={viewMode}
              className="min-h-0 min-w-0 flex-1 animate-in overflow-hidden duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
            >
              {viewMode === "trace" ? (
                <TraceFlowList
                  spans={filteredSpans}
                  allSpans={runSpans}
                  runs={session?.runs ?? []}
                  nowMs={nowMs}
                  selectedSpanId={selectedSpanId}
                  causalIds={causalIds}
                  collapsedIds={collapsedIds}
                  onToggleCollapse={handleToggleCollapse}
                  onSelectSpan={handleSelectSpan}
                  onHoverSpan={handleHoverSpan}
                  onResetFilters={() => {
                    setSearchQuery("")
                    setQuickFilter("all")
                    handleFilterQueryChange(createFilterQuery())
                  }}
                />
              ) : (
                <TraceFlowCanvas
                  spans={filteredSpans}
                  runs={session?.runs ?? []}
                  nowMs={nowMs}
                  selectedSpanId={selectedSpanId}
                  causalIds={causalIds}
                  fullscreen={fullscreen}
                  onToggleFullscreen={() => setCanvasFullscreen(!fullscreen)}
                  onSelectSpan={handleSelectSpan}
                  onClearSelection={() => setSelectedSpanId(null)}
                  onHoverSpan={handleHoverSpan}
                />
              )}
            </div>

            {/* 桌面端（>= lg）：右侧常驻可调宽详情栏，点击关闭后左侧自动铺满 */}
            {!isNarrow && selectedSpan && (
              <div className="flex min-h-0 shrink-0 animate-in duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 slide-in-from-right-2 motion-reduce:animate-none">
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="调整详情面板宽度"
                  onPointerDown={startResizeInspector}
                  className="w-1 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-foreground/30"
                />
                <div
                  className="min-h-0 shrink-0"
                  style={{ width: `${inspectorWidth}px` }}
                >
                  <TraceInspector
                    scores={session?.scores ?? []}
                    onScoreSaved={handleScoreSaved}
                    onScoreDeleted={handleScoreDeleted}
                    key={selectedSpan.id}
                    span={selectedSpan}
                    previousLlmSpan={previousLlmSpan}
                    parentSpan={parentSpan}
                    childSpans={childSpans}
                    compactionSpans={compactionSpans}
                    hasPrevSpan={selectedIndex > 0}
                    hasNextSpan={
                      selectedIndex >= 0 &&
                      selectedIndex < filteredSpans.length - 1
                    }
                    onStepPrev={() => stepToIndex(selectedIndex - 1)}
                    onStepNext={() => stepToIndex(selectedIndex + 1)}
                    onSelectSpan={handleSelectSpan}
                    onClose={() => setSelectedSpanId(null)}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* 仅窄屏（< lg）使用 Sheet 承载详情，桌面端绝不挂载 */}
      {isNarrow && (
        <Sheet
          open={Boolean(selectedSpan)}
          onOpenChange={(open) => {
            if (!open) setSelectedSpanId(null)
          }}
        >
          <SheetContent
            side="right"
            showCloseButton={false}
            className="w-full p-0 sm:max-w-lg"
          >
            <SheetHeader className="sr-only p-0">
              <SheetTitle>{selectedSpan?.name ?? "步骤详情"}</SheetTitle>
              <SheetDescription>
                查看追踪步骤的输入、输出与耗时明细
              </SheetDescription>
            </SheetHeader>
            {selectedSpan && (
              <TraceInspector
                scores={session?.scores ?? []}
                onScoreSaved={handleScoreSaved}
                onScoreDeleted={handleScoreDeleted}
                key={selectedSpan.id}
                span={selectedSpan}
                previousLlmSpan={previousLlmSpan}
                parentSpan={parentSpan}
                childSpans={childSpans}
                compactionSpans={compactionSpans}
                hasPrevSpan={selectedIndex > 0}
                hasNextSpan={
                  selectedIndex >= 0 && selectedIndex < filteredSpans.length - 1
                }
                onStepPrev={() => stepToIndex(selectedIndex - 1)}
                onStepNext={() => stepToIndex(selectedIndex + 1)}
                onSelectSpan={handleSelectSpan}
                onClose={() => setSelectedSpanId(null)}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}
