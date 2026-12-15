import {
  createFilterQuery,
  createFilterRule,
} from "@/components/reui/filters/filters-query"
import type {
  FilterField,
  FilterQuery,
} from "@/components/reui/filters/filters-types"
import {
  EQUALITY_OPERATORS,
  matchesQuery,
} from "@/features/workbench/model/filters"
import {
  TRACE_KIND,
  TRACE_LEVEL,
  TRACE_STATUS,
  type TraceRunSummary,
  type TraceSpan,
} from "../types/trace"
import { formatDurationMs } from "./trace-helpers"

/** 规则字段 id，与 matchesQuery 读取的取值键一致。 */
export const TRACE_FILTER_FIELD = {
  RUN: "runId",
  TURN: "turnIndex",
  LEVEL: "level",
  STATUS: "status",
  KIND: "kind",
  TOOL: "toolName",
} as const

const LEVEL_OPTIONS = [
  { value: TRACE_LEVEL.ERROR, label: "错误" },
  { value: TRACE_LEVEL.WARNING, label: "告警" },
  { value: TRACE_LEVEL.DEFAULT, label: "默认" },
  { value: TRACE_LEVEL.DEBUG, label: "调试" },
]

const STATUS_OPTIONS = [
  { value: TRACE_STATUS.RUNNING, label: "运行中" },
  { value: TRACE_STATUS.OK, label: "成功" },
  { value: TRACE_STATUS.ERROR, label: "失败" },
  { value: TRACE_STATUS.CANCELLED, label: "已取消" },
  { value: TRACE_STATUS.INTERRUPTED, label: "已中断" },
]

const KIND_OPTIONS = [
  { value: TRACE_KIND.RUN, label: "执行" },
  { value: TRACE_KIND.CONTEXT_ASSEMBLE, label: "上下文" },
  { value: TRACE_KIND.COMPACTION, label: "压缩" },
  { value: TRACE_KIND.LLM_CALL, label: "模型调用" },
  { value: TRACE_KIND.TOOL_CALL, label: "工具调用" },
  { value: TRACE_KIND.TOOL_APPROVAL, label: "审批" },
  { value: TRACE_KIND.PLAN_STEP, label: "计划步骤" },
  { value: TRACE_KIND.EVENT, label: "事件" },
]

/** 执行选项的标题截断长度：下拉面板宽度跟随值选择框，标题过长会被裁切。 */
const RUN_TITLE_LIMIT = 10

/**
 * 轨迹步骤的规则字段：执行、轮次与工具选项来自当前会话。
 * “执行”对应一次用户发送（行首 R1），“轮次”是执行内的模型请求序号（行首 第 n 轮），两者不可混用。
 */
export function traceFilterFields(
  runs: readonly TraceRunSummary[],
  spans: readonly TraceSpan[]
): FilterField[] {
  const tools = [
    ...new Set(
      spans
        .filter((span) => span.kind === TRACE_KIND.TOOL_CALL)
        .map((span) => span.name)
    ),
  ].sort()
  const runTitles = new Map(
    spans
      .filter((span) => span.kind === TRACE_KIND.RUN)
      .map((span) => [span.runId, span.name])
  )
  const turns = [
    ...new Set(
      spans.filter((span) => span.turnIndex > 0).map((span) => span.turnIndex)
    ),
  ].sort((a, b) => a - b)
  return [
    {
      id: TRACE_FILTER_FIELD.RUN,
      label: "执行",
      options: runs.map((run, index) => {
        const title = runTitles.get(run.id) ?? ""
        const short =
          title.length > RUN_TITLE_LIMIT
            ? `${title.slice(0, RUN_TITLE_LIMIT)}…`
            : title
        // Two lines: what was asked on top, run metrics below; the full title stays searchable.
        return {
          value: run.id,
          label: short ? `R${index + 1} · ${short}` : `R${index + 1}`,
          description: `${formatDurationMs(run.durationMs)} · ${run.modelCalls} 次模型调用`,
          keywords: title ? [title] : undefined,
        }
      }),
    },
    {
      id: TRACE_FILTER_FIELD.TURN,
      label: "轮次",
      options: turns.map((turn) => ({
        value: String(turn),
        label: `第 ${turn} 轮`,
      })),
    },
    { id: TRACE_FILTER_FIELD.LEVEL, label: "级别", options: LEVEL_OPTIONS },
    { id: TRACE_FILTER_FIELD.STATUS, label: "状态", options: STATUS_OPTIONS },
    { id: TRACE_FILTER_FIELD.KIND, label: "步骤类型", options: KIND_OPTIONS },
    {
      id: TRACE_FILTER_FIELD.TOOL,
      label: "工具",
      options: tools.map((name) => ({ value: name, label: name })),
    },
  ].map((field): FilterField => ({
    ...field,
    type: "select",
    operators: EQUALITY_OPERATORS,
    placeholder: `选择${field.label}`,
  }))
}

/** 打开会话时默认只看最近一次执行。 */
export function latestRunQuery(runs: readonly TraceRunSummary[]): FilterQuery {
  const latest = runs.at(-1)
  return createFilterQuery(
    latest
      ? [
          createFilterRule({
            id: "latest-run",
            path: [TRACE_FILTER_FIELD.RUN],
            operator: "is",
            value: latest.id,
          }),
        ]
      : []
  )
}

/** 按规则树筛选步骤，保留嵌套 AND、OR 与取反。 */
export function filterTraceSpans(
  spans: readonly TraceSpan[],
  query: FilterQuery
): TraceSpan[] {
  return spans.filter((span) =>
    matchesQuery(query, {
      [TRACE_FILTER_FIELD.RUN]: span.runId,
      [TRACE_FILTER_FIELD.TURN]: String(span.turnIndex),
      [TRACE_FILTER_FIELD.LEVEL]: span.level,
      [TRACE_FILTER_FIELD.STATUS]: span.status,
      [TRACE_FILTER_FIELD.KIND]: span.kind,
      [TRACE_FILTER_FIELD.TOOL]:
        span.kind === TRACE_KIND.TOOL_CALL ? span.name : "",
    })
  )
}
