import {
  TOOL_OUTCOME,
  TRACE_KIND,
  TRACE_LANE,
  TRACE_LEVEL,
  TRACE_STATUS,
  type TraceSpan,
} from "../types/trace"

/** 格式化毫秒耗时为紧凑易读文本。 */
export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms"
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`
  const mins = Math.floor(ms / 60_000)
  const secs = Math.round((ms % 60_000) / 1000)
  return `${mins}m ${secs}s`
}

/** 格式化 Token 数量（大数值用 K / M 缩写）。 */
export function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0"
  if (count < 1000) return String(Math.round(count))
  if (count < 1_000_000) return `${(count / 1000).toFixed(1)}K`
  return `${(count / 1_000_000).toFixed(2)}M`
}

/** 格式化美元成本；小额保留两位有效数字，避免显示为 $0.00。 */
export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0"
  if (usd >= 1) return `$${usd.toFixed(2)}`
  if (usd >= 0.01) return `$${usd.toFixed(3)}`
  return `$${usd.toPrecision(2)}`
}

/** 读取 generation 节点的成本合计；未上报成本时返回 0。 */
export function spanCostTotal(span: TraceSpan): number {
  const cost = span.attrs?.cost
  if (!cost || typeof cost !== "object") return 0
  const total = (cost as Record<string, unknown>).total
  return typeof total === "number" ? total : 0
}

/** 工具结局中文标签。 */
export const TOOL_OUTCOME_LABEL: Record<string, string> = {
  [TOOL_OUTCOME.SUCCESS]: "成功",
  [TOOL_OUTCOME.TOOL_ERROR]: "工具错误",
  [TOOL_OUTCOME.BLOCKED]: "已拦截",
  [TOOL_OUTCOME.REJECTED]: "已拒绝",
  [TOOL_OUTCOME.PLAN_MODE_DENIED]: "规划模式禁止",
  [TOOL_OUTCOME.CANCELLED]: "已取消",
  [TOOL_OUTCOME.INTERRUPTED]: "已中断",
}

/** 节点在 Langfuse 观测模型中的类型名。 */
export const OBSERVATION_TYPE_LABEL: Record<string, string> = {
  [TRACE_KIND.RUN]: "trace",
  [TRACE_KIND.CONTEXT_ASSEMBLE]: "span",
  [TRACE_KIND.COMPACTION]: "span",
  [TRACE_KIND.LLM_CALL]: "generation",
  [TRACE_KIND.TOOL_CALL]: "tool",
  [TRACE_KIND.TOOL_APPROVAL]: "span",
  [TRACE_KIND.PLAN_STEP]: "event",
  [TRACE_KIND.EVENT]: "event",
}

/**
 * 节点在列表中需要提示的状态徽章：运行中、失败、中断、取消，或状态正常但级别为告警/错误。
 * 正常完成且默认级别时返回 null。
 */
export function spanAttentionBadge(span: TraceSpan): {
  label: string
  variant: "destructive-light" | "warning-light" | "info-light"
} | null {
  if (span.status === TRACE_STATUS.RUNNING) {
    return { label: "running", variant: "info-light" }
  }
  if (
    span.status === TRACE_STATUS.ERROR ||
    span.status === TRACE_STATUS.INTERRUPTED
  ) {
    return { label: span.status, variant: "destructive-light" }
  }
  if (span.status === TRACE_STATUS.CANCELLED) {
    return { label: "cancelled", variant: "warning-light" }
  }
  if (span.level === TRACE_LEVEL.ERROR) {
    return { label: "error", variant: "destructive-light" }
  }
  if (span.level === TRACE_LEVEL.WARNING) {
    const outcome = span.attrs?.outcome
    return {
      label:
        typeof outcome === "string" && TOOL_OUTCOME_LABEL[outcome]
          ? TOOL_OUTCOME_LABEL[outcome]
          : "warning",
      variant: "warning-light",
    }
  }
  return null
}

/** 格式化比率为百分比字符串。 */
export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return "0%"
  return `${(ratio * 100).toFixed(1)}%`
}

/** 将 Span 状态映射到 ReUI Badge 语义变体。 */
export function traceStatusBadgeVariant(
  status: string
):
  | "success-light"
  | "destructive-light"
  | "warning-light"
  | "info-light"
  | "secondary" {
  switch (status) {
    case TRACE_STATUS.OK:
    case "completed":
      return "success-light"
    case TRACE_STATUS.ERROR:
    case "failed":
    case TRACE_STATUS.INTERRUPTED:
      return "destructive-light"
    case TRACE_STATUS.CANCELLED:
    case "cancelled":
      return "warning-light"
    case TRACE_STATUS.RUNNING:
    case "running":
    case "pending":
      return "info-light"
    default:
      return "secondary"
  }
}

/** 泳道显示名称。 */
export const TRACE_LANE_LABEL: Record<string, string> = {
  [TRACE_LANE.INPUT]: "上下文 / 压缩",
  [TRACE_LANE.MODEL]: "模型调用",
  [TRACE_LANE.TOOL]: "工具与审批",
  [TRACE_LANE.CONTROL]: "流程控制",
}

/** 泳道顺序（瀑布图固定行序）。 */
export const TRACE_LANE_ORDER = [
  TRACE_LANE.INPUT,
  TRACE_LANE.MODEL,
  TRACE_LANE.TOOL,
  TRACE_LANE.CONTROL,
] as const

/**
 * 计算与选中 Span 存在因果关系的上下游 Span ID 集合：
 * - 选中 LLM Turn：关联它触发的全部 Tool Call 及其审批子 Span。
 * - 选中 Tool Call / Approval：关联发起它的父 LLM Turn、子审批与同 Run 下一轮消费结果的 LLM Turn。
 */
export function computeCausalSpanIds(
  selected: TraceSpan | null,
  spans: readonly TraceSpan[]
): Set<string> {
  const related = new Set<string>()
  if (!selected) return related
  related.add(selected.id)

  const byId = new Map(spans.map((s) => [s.id, s]))

  // 向上追溯父链
  let cur: TraceSpan | undefined = selected
  while (cur?.parentSpanId) {
    related.add(cur.parentSpanId)
    cur = byId.get(cur.parentSpanId)
  }

  // 向下追溯子节点（含审批子 Span）
  for (const span of spans) {
    if (span.parentSpanId && related.has(span.parentSpanId)) {
      related.add(span.id)
    }
  }

  // 若选中 tool.call 或其审批，额外关联同 Run 中紧随其后的下一轮 llm.call（消费了工具结果）
  if (
    selected.kind === TRACE_KIND.TOOL_CALL ||
    selected.kind === TRACE_KIND.TOOL_APPROVAL
  ) {
    const nextLlm = spans.find(
      (s) =>
        s.runId === selected.runId &&
        s.kind === TRACE_KIND.LLM_CALL &&
        s.turnIndex === selected.turnIndex + 1
    )
    if (nextLlm) related.add(nextLlm.id)
  }

  return related
}

/** 扁平化的执行树节点，用于缩进、折叠与瀑布时间条渲染。 */
export interface TraceTreeRow {
  span: TraceSpan
  depth: number
  hasChildren: boolean
  childCount: number
  isLastChild: boolean
  ancestorHasNextSibling: boolean[]
  offsetMs: number
  liveDurationMs: number
}

/** 计算单个 Span 的实时耗时（运行中时按当前时间推算）。 */
export function resolveSpanDurationMs(span: TraceSpan, nowMs: number): number {
  if (span.status === TRACE_STATUS.RUNNING && !span.endedAt) {
    const startMs = new Date(span.startedAt).getTime()
    return Number.isFinite(startMs) ? Math.max(nowMs - startMs, 1) : 1
  }
  return Math.max(span.durationMs, 0)
}

/** 计算一组 Span 覆盖的时间窗口起点与总跨度，用于瀑布时间条对齐。 */
export function computeTraceTimeWindow(
  spans: readonly TraceSpan[],
  nowMs: number
): { startMs: number; totalMs: number } {
  if (spans.length === 0) return { startMs: 0, totalMs: 1 }
  let minStart = Number.POSITIVE_INFINITY
  let maxEnd = 0
  for (const span of spans) {
    const start = new Date(span.startedAt).getTime()
    if (!Number.isFinite(start)) continue
    const end = start + resolveSpanDurationMs(span, nowMs)
    if (start < minStart) minStart = start
    if (end > maxEnd) maxEnd = end
  }
  if (!Number.isFinite(minStart)) return { startMs: 0, totalMs: 1 }
  return { startMs: minStart, totalMs: Math.max(maxEnd - minStart, 1) }
}

/** 按 parentSpanId 构造层级执行树并展平为可折叠的可见行列表；Run 根节点的子步骤与根同级展示。 */
export function buildTraceTreeRows(
  spans: readonly TraceSpan[],
  collapsedIds: ReadonlySet<string>,
  windowStartMs: number,
  nowMs: number
): TraceTreeRow[] {
  const byId = new Map(spans.map((s) => [s.id, s]))
  const childrenByParent = new Map<string, TraceSpan[]>()
  const roots: TraceSpan[] = []

  for (const span of spans) {
    if (span.parentSpanId && byId.has(span.parentSpanId)) {
      const list = childrenByParent.get(span.parentSpanId) ?? []
      list.push(span)
      childrenByParent.set(span.parentSpanId, list)
    } else {
      roots.push(span)
    }
  }

  const rows: TraceTreeRow[] = []
  const visited = new Set<string>()

  const walk = (
    list: readonly TraceSpan[],
    depth: number,
    ancestors: boolean[]
  ) => {
    list.forEach((span, index) => {
      if (visited.has(span.id)) return
      visited.add(span.id)
      const children = childrenByParent.get(span.id) ?? []
      const isLastChild = index === list.length - 1
      const startMs = new Date(span.startedAt).getTime()
      const offsetMs = Number.isFinite(startMs)
        ? Math.max(startMs - windowStartMs, 0)
        : 0
      rows.push({
        span,
        depth,
        hasChildren: children.length > 0,
        childCount: children.length,
        isLastChild,
        ancestorHasNextSibling: ancestors,
        offsetMs,
        liveDurationMs: resolveSpanDurationMs(span, nowMs),
      })
      if (children.length > 0 && !collapsedIds.has(span.id)) {
        // Every parent, the run root included, nests its steps one level deeper.
        walk(children, depth + 1, [...ancestors, !isLastChild])
      }
    })
  }

  walk(roots, 0, [])
  return rows
}

/** 将消息数组序列化为便于前缀 Diff 对比的稳定文本。 */
export function stringifyMessagesForDiff(messages: unknown): string {
  if (!Array.isArray(messages)) return ""
  return messages
    .map((msg, idx) => {
      if (!msg || typeof msg !== "object") return `[${idx}] ${String(msg)}`
      const record = msg as Record<string, unknown>
      const role = typeof record.role === "string" ? record.role : "unknown"
      const content =
        typeof record.content === "string"
          ? record.content
          : JSON.stringify(record.content, null, 2)
      return `--- [${idx + 1}] ${role.toUpperCase()} ---\n${content}`
    })
    .join("\n\n")
}
