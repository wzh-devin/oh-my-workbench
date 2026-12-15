import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import dagre from "@dagrejs/dagre"
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useUpdateNodeInternals,
  useViewport,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react"
import {
  ArrowDownUpIcon,
  ArrowLeftRightIcon,
  BrainCircuitIcon,
  GitBranchIcon,
  ExpandIcon,
  LayersIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  ScanIcon,
  ShrinkIcon,
  ShieldAlertIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react"
import { cn } from "cn"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import {
  TRACE_KIND,
  TRACE_LANE,
  TRACE_LEVEL,
  type TraceRunSummary,
  type TraceSpan,
} from "../types/trace"
import {
  formatDurationMs,
  formatPercent,
  formatTokenCount,
  resolveSpanDurationMs,
  spanAttentionBadge,
} from "../utils/trace-helpers"

/** 节点数据只放布局相关字段：选中、计时等高频变化经 context 下发，避免每次点击重建全部节点。 */
interface TraceNodeData extends Record<string, unknown> {
  span: TraceSpan
  direction: "LR" | "TB"
}

interface TraceCanvasState {
  selectedSpanId: string | null
  causalIds: ReadonlySet<string>
  nowMs: number
  onSelect: (span: TraceSpan) => void
  onHover?: (span: TraceSpan) => void
}

const TraceCanvasContext = createContext<TraceCanvasState | null>(null)

type SpanFlowNode = Node<TraceNodeData, "traceSpan">

/** 一次执行（用户发送一条消息）的泳道标题。 */
interface RunLaneData extends Record<string, unknown> {
  label: string
  title: string
  meta: string
}

type RunLaneFlowNode = Node<RunLaneData, "runLane">
type TraceFlowNode = SpanFlowNode | RunLaneFlowNode

const NODE_WIDTH = 264
const NODE_HEIGHT = 88
/** 低于该缩放时节点文字难以辨认：整图放不下就改为聚焦选中或首个节点。 */
const READABLE_ZOOM = 0.6
/** 聚焦单个节点时的缩放。 */
const FOCUS_ZOOM = 0.9
const FIT_OPTIONS = { padding: 0.2, maxZoom: 1, duration: 200 } as const
/** 按下到松开移动小于该距离仍算点击，超过才开始拖动节点。 */
const NODE_CLICK_TOLERANCE_PX = 6

const LANE_ICON_COLOR: Record<string, string> = {
  [TRACE_LANE.INPUT]: "text-amber-600 dark:text-amber-400",
  [TRACE_LANE.MODEL]: "text-sky-600 dark:text-sky-400",
  [TRACE_LANE.TOOL]: "text-emerald-600 dark:text-emerald-400",
  [TRACE_LANE.CONTROL]: "text-violet-600 dark:text-violet-400",
}

const LANE_TTFT_SOFT: Record<string, string> = {
  [TRACE_LANE.MODEL]: "bg-sky-500/30 dark:bg-sky-400/30",
}

const LANE_TTFT_SOLID: Record<string, string> = {
  [TRACE_LANE.MODEL]: "bg-sky-500/80 dark:bg-sky-400/80",
}

/** 根据 Span 类型返回对应线性图标。 */
function NodeIcon({ kind, className }: { kind: string; className?: string }) {
  switch (kind) {
    case TRACE_KIND.LLM_CALL:
      return <BrainCircuitIcon className={className} aria-hidden="true" />
    case TRACE_KIND.TOOL_CALL:
      return <WrenchIcon className={className} aria-hidden="true" />
    case TRACE_KIND.TOOL_APPROVAL:
      return <ShieldAlertIcon className={className} aria-hidden="true" />
    case TRACE_KIND.COMPACTION:
      return <LayersIcon className={className} aria-hidden="true" />
    case TRACE_KIND.CONTEXT_ASSEMBLE:
      return <SparklesIcon className={className} aria-hidden="true" />
    default:
      return <GitBranchIcon className={className} aria-hidden="true" />
  }
}

/** 可拖动的拓扑节点卡片：克制边框，支持自由拖动排布与点击选中。 */
function TraceSpanNode({ data }: NodeProps<SpanFlowNode>) {
  const { span, direction } = data
  const canvas = useContext(TraceCanvasContext)
  if (!canvas)
    throw new Error("TraceSpanNode must render inside TraceFlowCanvas")
  const { onSelect, onHover } = canvas
  const selected = span.id === canvas.selectedSpanId
  const isCausal = canvas.causalIds.has(span.id)
  const liveDurationMs = resolveSpanDurationMs(span, canvas.nowMs)
  const isError = span.level === TRACE_LEVEL.ERROR
  const attention = spanAttentionBadge(span)
  const attrs = span.attrs ?? {}
  const usage =
    attrs.usage && typeof attrs.usage === "object"
      ? (attrs.usage as Record<string, number>)
      : null
  const cacheHitRate =
    typeof attrs.cacheHitRate === "number" ? attrs.cacheHitRate : null
  const ttftPct =
    span.kind === TRACE_KIND.LLM_CALL && span.ttftMs && liveDurationMs > 0
      ? Math.min(88, (span.ttftMs / liveDurationMs) * 100)
      : 0

  const targetPos = direction === "LR" ? Position.Left : Position.Top
  const sourcePos = direction === "LR" ? Position.Right : Position.Bottom

  const telemetryParts: string[] = [
    ...(span.ttftMs ? [`TTFT ${formatDurationMs(span.ttftMs)}`] : []),
    ...(cacheHitRate !== null && cacheHitRate > 0
      ? [`缓存 ${formatPercent(cacheHitRate)}`]
      : []),
    ...(usage
      ? [
          `${formatTokenCount(usage.inputTokens ?? 0)}→${formatTokenCount(usage.outputTokens ?? 0)}`,
        ]
      : typeof attrs.toolCount === "number"
        ? [`${attrs.toolCount} 工具`]
        : []),
  ]

  return (
    <div
      role="button"
      tabIndex={0}
      onMouseEnter={() => onHover?.(span)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onSelect(span)
        }
      }}
      className={cn(
        "relative flex w-[264px] cursor-grab flex-col overflow-hidden rounded-lg border bg-card transition-colors outline-none active:cursor-grabbing",
        "focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? "border-foreground bg-muted/40"
          : isCausal
            ? "border-foreground/40"
            : isError
              ? "border-destructive/60"
              : "border-border hover:border-foreground/30"
      )}
    >
      <Handle
        type="target"
        position={targetPos}
        className="!size-1.5 !border-0 !bg-muted-foreground/50"
      />

      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <NodeIcon
              kind={span.kind}
              className={cn(
                "size-4 shrink-0",
                isError
                  ? "text-destructive"
                  : (LANE_ICON_COLOR[span.lane] ?? "text-muted-foreground")
              )}
            />
            <span className="truncate text-sm font-medium text-foreground">
              {span.name}
            </span>
          </div>
          <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
            {formatDurationMs(liveDurationMs)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">{span.summary || span.kind}</span>
          {attention && (
            <Badge variant={attention.variant}>{attention.label}</Badge>
          )}
        </div>

        {telemetryParts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            {telemetryParts.map((part, idx) => (
              <span key={part} className="inline-flex items-center gap-1.5">
                {idx > 0 && (
                  <span
                    aria-hidden="true"
                    className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
                  />
                )}
                <span>{part}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {ttftPct > 0 && !isError && (
        <div className="flex h-0.5 w-full bg-muted">
          <div
            className={cn(
              "h-full",
              LANE_TTFT_SOFT[span.lane] ?? "bg-foreground/30"
            )}
            style={{ width: `${ttftPct}%` }}
          />
          <div
            className={cn(
              "h-full flex-1",
              LANE_TTFT_SOLID[span.lane] ?? "bg-foreground/75"
            )}
          />
        </div>
      )}

      <Handle
        type="source"
        position={sourcePos}
        className="!size-1.5 !border-0 !bg-muted-foreground/50"
      />
    </div>
  )
}

/** 执行泳道：只画边框与标题，不接收指针事件，点击和拖动都落到下面的画布或节点上。 */
function RunLane({ data }: NodeProps<RunLaneFlowNode>) {
  return (
    <div className="flex h-full w-full flex-col rounded-xl border border-dashed border-border bg-muted/20">
      <div className="flex min-w-0 items-center gap-2 px-6 pt-4">
        <span className="rounded-sm bg-sky-500/10 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-sky-700 tabular-nums dark:bg-sky-400/15 dark:text-sky-300">
          {data.label}
        </span>
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {data.title}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {data.meta}
        </span>
      </div>
    </div>
  )
}

const nodeTypes = { traceSpan: TraceSpanNode, runLane: RunLane }

/** 泳道内边距、标题高度与泳道间距（画布坐标）。 */
const LANE_PADDING = 24
const LANE_HEADER = 40
const LANE_GAP = 40

interface RunLaneBox {
  runId: string
  x: number
  y: number
  width: number
  height: number
}

interface TraceEdgePair {
  source: string
  target: string
}

/**
 * 每次执行单独用 Dagre 排版成一条泳道，再按时间顺序堆叠：横向流时泳道从上到下，纵向流时从左到右。
 * 与选中态无关，点击不会重新排版。
 */
function computeTraceLayout(
  spans: readonly TraceSpan[],
  direction: "LR" | "TB"
): {
  positions: Map<string, { x: number; y: number }>
  edgePairs: TraceEdgePair[]
  lanes: RunLaneBox[]
} {
  const idSet = new Set(spans.map((s) => s.id))
  const byRun = new Map<string, TraceSpan[]>()
  for (const span of spans) {
    const list = byRun.get(span.runId) ?? []
    list.push(span)
    byRun.set(span.runId, list)
  }

  const edgePairs: TraceEdgePair[] = []
  const runLayouts = [...byRun].map(([runId, runSpans]) => {
    const runPairs: TraceEdgePair[] = []
    let prevSpineId: string | null = null
    let pendingToolIds: string[] = []
    for (const span of runSpans) {
      if (span.parentSpanId && idSet.has(span.parentSpanId)) {
        runPairs.push({ source: span.parentSpanId, target: span.id })
        if (span.kind === TRACE_KIND.TOOL_CALL) {
          pendingToolIds.push(span.id)
        }
      } else {
        if (pendingToolIds.length > 0) {
          for (const toolId of pendingToolIds) {
            runPairs.push({ source: toolId, target: span.id })
          }
          pendingToolIds = []
        } else if (prevSpineId) {
          runPairs.push({ source: prevSpineId, target: span.id })
        }
        prevSpineId = span.id
      }
    }
    edgePairs.push(...runPairs)

    const g = new dagre.graphlib.Graph()
    g.setDefaultEdgeLabel(() => ({}))
    g.setGraph({
      rankdir: direction,
      nodesep: direction === "LR" ? 28 : 36,
      ranksep: direction === "LR" ? 56 : 44,
    })
    for (const span of runSpans) {
      g.setNode(span.id, { width: NODE_WIDTH, height: NODE_HEIGHT })
    }
    for (const pair of runPairs) g.setEdge(pair.source, pair.target)
    dagre.layout(g)

    const points = runSpans.map((span) => {
      const pos = g.node(span.id)
      return {
        id: span.id,
        x: (pos?.x ?? 0) - NODE_WIDTH / 2,
        y: (pos?.y ?? 0) - NODE_HEIGHT / 2,
      }
    })
    const minX = Math.min(...points.map((p) => p.x))
    const minY = Math.min(...points.map((p) => p.y))
    return {
      runId,
      points: points.map((p) => ({ ...p, x: p.x - minX, y: p.y - minY })),
      width: Math.max(...points.map((p) => p.x)) - minX + NODE_WIDTH,
      height: Math.max(...points.map((p) => p.y)) - minY + NODE_HEIGHT,
    }
  })

  // Lanes share one cross-axis size so stacked lanes line up as a table of runs.
  const crossSize =
    direction === "LR"
      ? Math.max(0, ...runLayouts.map((run) => run.width))
      : Math.max(0, ...runLayouts.map((run) => run.height))
  const positions = new Map<string, { x: number; y: number }>()
  const lanes: RunLaneBox[] = []
  let cursor = 0
  for (const run of runLayouts) {
    const box: RunLaneBox =
      direction === "LR"
        ? {
            runId: run.runId,
            x: 0,
            y: cursor,
            width: crossSize + LANE_PADDING * 2,
            height: run.height + LANE_HEADER + LANE_PADDING * 2,
          }
        : {
            runId: run.runId,
            x: cursor,
            y: 0,
            width: run.width + LANE_PADDING * 2,
            height: crossSize + LANE_HEADER + LANE_PADDING * 2,
          }
    lanes.push(box)
    cursor += (direction === "LR" ? box.height : box.width) + LANE_GAP
    for (const point of run.points) {
      positions.set(point.id, {
        x: box.x + LANE_PADDING + point.x,
        y: box.y + LANE_HEADER + LANE_PADDING + point.y,
      })
    }
  }

  return { positions, edgePairs, lanes }
}

/** 按选中与因果链为边着色；只依赖边列表，选中变化时不触发 Dagre。 */
function styleTraceEdges(
  edgePairs: readonly TraceEdgePair[],
  selectedSpanId: string | null,
  causalIds: ReadonlySet<string>
): Edge[] {
  return edgePairs.map(({ source, target }, idx) => {
    const isHighlighted =
      Boolean(selectedSpanId) &&
      (causalIds.has(source) || causalIds.has(target))
    return {
      id: `e-${source}-${target}-${idx}`,
      source,
      target,
      type: "smoothstep",
      style: {
        stroke: isHighlighted
          ? "var(--foreground)"
          : "color-mix(in oklab, var(--muted-foreground) 40%, transparent)",
        strokeWidth: isHighlighted ? 1.5 : 1,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 12,
        height: 12,
        color: isHighlighted
          ? "var(--foreground)"
          : "color-mix(in oklab, var(--muted-foreground) 45%, transparent)",
      },
    }
  })
}

interface TraceFlowCanvasProps {
  spans: readonly TraceSpan[]
  /** 会话全部执行，泳道编号 R1、R2… 与轨迹列表一致，不随筛选变化。 */
  runs: readonly TraceRunSummary[]
  nowMs: number
  selectedSpanId: string | null
  causalIds: ReadonlySet<string>
  fullscreen: boolean
  onToggleFullscreen: () => void
  onSelectSpan: (span: TraceSpan) => void
  onClearSelection: () => void
  onHoverSpan?: (span: TraceSpan) => void
}

function TraceFlowCanvasInner({
  spans: inputSpans,
  runs,
  nowMs,
  selectedSpanId,
  causalIds,
  fullscreen,
  onToggleFullscreen,
  onSelectSpan,
  onClearSelection,
  onHoverSpan,
}: TraceFlowCanvasProps) {
  // The run root only groups a run's steps; drawn as a node it would connect to every step and hide the flow.
  const spans = useMemo(
    () => inputSpans.filter((span) => span.kind !== TRACE_KIND.RUN),
    [inputSpans]
  )
  const [direction, setDirection] = useState<"LR" | "TB">("LR")
  // Nodes are owned here and updated with applyNodeChanges, so xyflow's measured sizes survive
  // re-renders; rebuilding node objects without `measured` hides every node until re-measured.
  const [nodes, setNodes] = useState<TraceFlowNode[]>([])
  const [hasManualOffsets, setHasManualOffsets] = useState(false)
  const { fitView, zoomIn, zoomOut, setCenter, getZoom, getNode } =
    useReactFlow()
  const surfaceRef = useRef<HTMLDivElement>(null)
  const idsInLayout = useMemo(
    () => new Set(spans.map((span) => span.id)),
    [spans]
  )
  const layoutKey = `${spans.map((s) => s.id).join(",")}-${direction}`

  const { positions, edgePairs, lanes } = useMemo(
    () => computeTraceLayout(spans, direction),
    [spans, direction]
  )

  const laneData = useMemo(() => {
    const titles = new Map(
      inputSpans
        .filter((span) => span.kind === TRACE_KIND.RUN)
        .map((span) => [span.runId, span.name])
    )
    return new Map(
      runs.map((run, index): [string, RunLaneData] => [
        run.id,
        {
          label: `R${index + 1}`,
          title: titles.get(run.id) ?? "",
          meta: `${formatDurationMs(run.durationMs)} · ${run.modelCalls} 次模型调用`,
        },
      ])
    )
  }, [inputSpans, runs])
  const edges = useMemo(
    () => styleTraceEdges(edgePairs, selectedSpanId, causalIds),
    [edgePairs, selectedSpanId, causalIds]
  )

  // Sync nodes from the layout. A new layout (node set or direction changed) drops dragged offsets;
  // data-only updates keep each node's position and object identity when nothing changed.
  const syncedLayout = useRef<string | null>(null)
  useEffect(() => {
    const relayout = syncedLayout.current !== layoutKey
    syncedLayout.current = layoutKey
    if (relayout) setHasManualOffsets(false)
    setNodes((previous) => {
      const byId = new Map(previous.map((node) => [node.id, node]))
      // Lanes come first so they render beneath the step nodes.
      const laneNodes = lanes.map((lane): TraceFlowNode => {
        const id = `lane:${lane.runId}`
        const old = byId.get(id)
        const data = laneData.get(lane.runId) ?? {
          label: "",
          title: "",
          meta: "",
        }
        if (
          old?.type === "runLane" &&
          !relayout &&
          old.data.label === data.label &&
          old.data.title === data.title &&
          old.data.meta === data.meta
        ) {
          return old
        }
        return {
          // Keep xyflow's measured size; a node rebuilt without it is hidden until re-measured.
          ...(old?.type === "runLane" ? old : {}),
          id,
          type: "runLane",
          position: { x: lane.x, y: lane.y },
          width: lane.width,
          height: lane.height,
          data,
          draggable: false,
          selectable: false,
          focusable: false,
          zIndex: -1,
          // Overrides xyflow's inline pointer-events so pans and pane clicks pass through the lane.
          style: { pointerEvents: "none" },
        }
      })
      const spanNodes = spans.map((span): TraceFlowNode => {
        const old = byId.get(span.id)
        const position =
          !relayout && old
            ? old.position
            : (positions.get(span.id) ?? { x: 0, y: 0 })
        if (
          old?.type === "traceSpan" &&
          old.position === position &&
          old.data.span === span &&
          old.data.direction === direction
        ) {
          return old
        }
        return {
          ...(old?.type === "traceSpan" ? old : {}),
          id: span.id,
          type: "traceSpan",
          position,
          data: { span, direction },
        }
      })
      return [...laneNodes, ...spanNodes]
    })
  }, [spans, positions, lanes, laneData, direction, layoutKey])

  // Handles move between left/right and top/bottom with the direction, but xyflow caches handle
  // bounds until a node resizes, which a direction switch never does. Re-measure after the new
  // handles have rendered so edges attach to the new sides.
  const updateNodeInternals = useUpdateNodeInternals()
  const measuredDirection = useRef(direction)
  useEffect(() => {
    if (measuredDirection.current === direction) return
    measuredDirection.current = direction
    // Two frames: the first lets React commit the nodes re-rendered with the new handle sides.
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() =>
        updateNodeInternals(spans.map((span) => span.id))
      )
    })
    return () => window.cancelAnimationFrame(frame)
    // Only a direction switch moves handles; span updates keep their sides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direction, updateNodeInternals])

  /** 居中显示某个节点，保持当前缩放但不低于可读缩放。 */
  const focusNode = useCallback(
    (id: string) => {
      const node = getNode(id)
      if (!node) return
      void setCenter(
        node.position.x + NODE_WIDTH / 2,
        node.position.y + NODE_HEIGHT / 2,
        { zoom: Math.max(getZoom(), READABLE_ZOOM), duration: 200 }
      )
    },
    [getNode, getZoom, setCenter]
  )

  /** 整图能以可读缩放放下就适配全图，否则聚焦选中节点（无选中时取首个节点）。 */
  const showOverview = useCallback(() => {
    const surface = surfaceRef.current
    const ids = spans.map((span) => span.id)
    if (!surface || ids.length === 0) return
    const xs = ids.map((id) => positions.get(id)?.x ?? 0)
    const ys = ids.map((id) => positions.get(id)?.y ?? 0)
    const width = Math.max(...xs) - Math.min(...xs) + NODE_WIDTH
    const height = Math.max(...ys) - Math.min(...ys) + NODE_HEIGHT
    const fitZoom = Math.min(
      surface.clientWidth / (width * (1 + FIT_OPTIONS.padding)),
      surface.clientHeight / (height * (1 + FIT_OPTIONS.padding))
    )
    if (fitZoom >= READABLE_ZOOM) {
      void fitView(FIT_OPTIONS)
      return
    }
    const target =
      selectedSpanId && positions.has(selectedSpanId) ? selectedSpanId : ids[0]
    const pos = positions.get(target) ?? { x: 0, y: 0 }
    void setCenter(pos.x + NODE_WIDTH / 2, pos.y + NODE_HEIGHT / 2, {
      zoom: FOCUS_ZOOM,
      duration: 200,
    })
  }, [spans, positions, selectedSpanId, fitView, setCenter])

  // Re-frame when the direction flips or the node set is replaced (filters). A live run that only
  // appends nodes keeps the user's viewport instead of jumping back to the overview.
  const framed = useRef<{
    ids: ReadonlySet<string>
    direction: string
    key: string
  } | null>(null)
  useEffect(() => {
    const previous = framed.current
    framed.current = { ids: idsInLayout, direction, key: layoutKey }
    if (previous?.key === layoutKey) return
    const appendedOnly =
      previous !== null &&
      previous.direction === direction &&
      [...previous.ids].every((id) => idsInLayout.has(id))
    if (appendedOnly) return
    const frame = window.requestAnimationFrame(showOverview)
    return () => window.cancelAnimationFrame(frame)
    // Framing follows the layout only; showOverview also changes with each selection click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey])

  // Stepping from the inspector or keyboard brings an off-screen selection into view.
  useEffect(() => {
    const surface = surfaceRef.current
    if (!selectedSpanId || !surface) return
    const element = surface.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(selectedSpanId)}"]`
    )
    if (!element) return
    const view = surface.getBoundingClientRect()
    const box = element.getBoundingClientRect()
    const visible =
      box.left >= view.left &&
      box.right <= view.right &&
      box.top >= view.top &&
      box.bottom <= view.bottom
    if (!visible) focusNode(selectedSpanId)
  }, [selectedSpanId, focusNode])

  const handleNodesChange = useCallback(
    (changes: NodeChange<TraceFlowNode>[]) => {
      setNodes((current) => applyNodeChanges(changes, current))
      if (
        changes.some((change) => change.type === "position" && change.dragging)
      ) {
        setHasManualOffsets(true)
      }
    },
    []
  )

  const canvasState = useMemo<TraceCanvasState>(
    () => ({
      selectedSpanId,
      causalIds,
      nowMs,
      onSelect: onSelectSpan,
      onHover: onHoverSpan,
    }),
    [selectedSpanId, causalIds, nowMs, onSelectSpan, onHoverSpan]
  )

  const toggleDirection = useCallback(() => {
    setDirection((d) => (d === "LR" ? "TB" : "LR"))
  }, [])

  const resetLayout = useCallback(() => {
    setHasManualOffsets(false)
    setNodes((current) =>
      current.map((node) => ({
        ...node,
        position: positions.get(node.id) ?? node.position,
      }))
    )
    window.requestAnimationFrame(showOverview)
  }, [positions, showOverview])

  return (
    <TraceCanvasContext.Provider value={canvasState}>
      <div ref={surfaceRef} className="relative h-full w-full bg-background">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={handleNodesChange}
          // xyflow skips the click that ends a drag, so moving a node does not open the drawer.
          onNodeClick={(_, node) => {
            if (node.type === "traceSpan") onSelectSpan(node.data.span)
          }}
          // Clicking empty canvas closes the details drawer; a drag pans and does not count as a click.
          onPaneClick={onClearSelection}
          onNodeDoubleClick={(_, node) =>
            void fitView({
              nodes: [{ id: node.id }],
              maxZoom: 1.2,
              duration: 200,
            })
          }
          minZoom={0.1}
          maxZoom={1.5}
          // Trackpad and wheel scroll pan the canvas; pinch or ⌘ / Ctrl + scroll zooms.
          panOnScroll
          zoomOnScroll={false}
          nodesDraggable
          // xyflow drops the click once the pointer moves 1px (click distance 0, drag threshold 1),
          // so a slightly shaky press or trackpad tap was read as a drag and needed a second click.
          // Movement under 6px still counts as a click and does not move the node.
          nodeClickDistance={NODE_CLICK_TOLERANCE_PX}
          nodeDragThreshold={NODE_CLICK_TOLERANCE_PX}
          nodesConnectable={false}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            className="opacity-35"
          />
          {spans.length > 6 && (
            <MiniMap
              pannable
              zoomable
              ariaLabel="拓扑缩略图"
              nodeStrokeWidth={0}
              nodeClassName={(node) =>
                node.type === "runLane"
                  ? "is-lane"
                  : node.id === selectedSpanId
                    ? "is-selected"
                    : ""
              }
              // Fills come from CSS so they follow theme tokens; SVG fill attributes cannot read them.
              className="!rounded-lg !border !border-border !bg-card [&_.react-flow__minimap-mask]:fill-muted/70 [&_.react-flow__minimap-node]:fill-muted-foreground/45 [&_.react-flow__minimap-node.is-lane]:fill-muted/60 [&_.react-flow__minimap-node.is-selected]:fill-foreground"
            />
          )}
        </ReactFlow>

        {/* 左下角画布控制条 */}
        <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1 rounded-lg border border-border bg-card p-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="缩小画布"
            title="缩小"
            onClick={() => void zoomOut({ duration: 200 })}
          >
            <MinusIcon aria-hidden="true" />
          </Button>
          <ZoomLevelButton />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="放大画布"
            title="放大"
            onClick={() => void zoomIn({ duration: 200 })}
          >
            <PlusIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="显示全图"
            title="显示全图"
            onClick={() => void fitView({ ...FIT_OPTIONS, minZoom: 0.1 })}
          >
            <ScanIcon aria-hidden="true" />
          </Button>
          <Separator orientation="vertical" className="my-auto h-4" />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleDirection}
            title={direction === "LR" ? "切换为纵向流" : "切换为横向流"}
          >
            {direction === "LR" ? (
              <ArrowDownUpIcon aria-hidden="true" />
            ) : (
              <ArrowLeftRightIcon aria-hidden="true" />
            )}
            <span>{direction === "LR" ? "纵向" : "横向"}</span>
          </Button>
          {hasManualOffsets && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={resetLayout}
              title="恢复自动排布"
            >
              <RotateCcwIcon aria-hidden="true" />
              <span>重置布局</span>
            </Button>
          )}
          <Separator orientation="vertical" className="my-auto h-4" />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={fullscreen}
            title={fullscreen ? "退出全屏（Esc）" : "全屏查看"}
            onClick={onToggleFullscreen}
          >
            {fullscreen ? (
              <ShrinkIcon aria-hidden="true" />
            ) : (
              <ExpandIcon aria-hidden="true" />
            )}
            <span>{fullscreen ? "退出全屏" : "全屏"}</span>
          </Button>
        </div>
      </div>
    </TraceCanvasContext.Provider>
  )
}

/** 当前缩放比例，点击恢复 100%；单独订阅视口，平移缩放时不重渲染整张画布。 */
function ZoomLevelButton() {
  const { zoom } = useViewport()
  const { zoomTo } = useReactFlow()
  const percent = Math.round(zoom * 100)
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={`当前缩放 ${percent}%，点击恢复 100%`}
      title="恢复 100%"
      className="min-w-14 font-mono tabular-nums"
      onClick={() => void zoomTo(1, { duration: 200 })}
    >
      {percent}%
    </Button>
  )
}

/** 交互式执行拓扑画布：节点拖动、自动排版、聚焦选中、缩放与全屏查看。 */
export function TraceFlowCanvas(props: TraceFlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <TraceFlowCanvasInner {...props} />
    </ReactFlowProvider>
  )
}
