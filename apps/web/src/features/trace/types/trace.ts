/** Trace 泳道分类枚举。 */
export const TRACE_LANE = {
  INPUT: "input",
  MODEL: "model",
  TOOL: "tool",
  CONTROL: "control",
} as const

export type TraceLane = (typeof TRACE_LANE)[keyof typeof TRACE_LANE]

/** Trace 节点类型枚举。 */
export const TRACE_KIND = {
  CONTEXT_ASSEMBLE: "context.assemble",
  COMPACTION: "compaction",
  LLM_CALL: "llm.call",
  TOOL_CALL: "tool.call",
  TOOL_APPROVAL: "tool.approval",
  PLAN_STEP: "plan.step",
  /** Run 根节点：每个 Run 唯一，状态与 Run 终态一致。 */
  RUN: "run",
  /** 零时长事件，如模型流空闲超时。 */
  EVENT: "event",
} as const

export type TraceKind = (typeof TRACE_KIND)[keyof typeof TRACE_KIND]

/** Trace 节点状态枚举。 */
export const TRACE_STATUS = {
  RUNNING: "running",
  OK: "ok",
  ERROR: "error",
  CANCELLED: "cancelled",
  INTERRUPTED: "interrupted",
} as const

export type TraceStatus = (typeof TRACE_STATUS)[keyof typeof TRACE_STATUS]

/** Trace 节点严重级别枚举，对齐 Langfuse observation level。 */
export const TRACE_LEVEL = {
  DEBUG: "debug",
  DEFAULT: "default",
  WARNING: "warning",
  ERROR: "error",
} as const

export type TraceLevel = (typeof TRACE_LEVEL)[keyof typeof TRACE_LEVEL]

/** 工具调用结局枚举：拦截与拒绝属于正常控制流，以告警而非错误呈现。 */
export const TOOL_OUTCOME = {
  SUCCESS: "success",
  TOOL_ERROR: "tool_error",
  BLOCKED: "blocked",
  REJECTED: "rejected",
  PLAN_MODE_DENIED: "plan_mode_denied",
  CANCELLED: "cancelled",
  INTERRUPTED: "interrupted",
} as const

export type ToolOutcome = (typeof TOOL_OUTCOME)[keyof typeof TOOL_OUTCOME]

/** Trace 评分名称：user_feedback 取 0/1，quality 取 1–5。 */
export const TRACE_SCORE_NAME = {
  USER_FEEDBACK: "user_feedback",
  QUALITY: "quality",
} as const

export type TraceScoreName =
  (typeof TRACE_SCORE_NAME)[keyof typeof TRACE_SCORE_NAME]

/** 执行记录列表的用户反馈筛选值。 */
export const TRACE_FEEDBACK_FILTER = {
  POSITIVE: "positive",
  NEGATIVE: "negative",
} as const

export type TraceFeedbackFilter =
  (typeof TRACE_FEEDBACK_FILTER)[keyof typeof TRACE_FEEDBACK_FILTER]

export interface TraceUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  contextTokens: number
  contextWindow: number
  modelCalls: number
  modelConfigId?: string
}

export interface TraceToolStatItem {
  toolName: string
  category: string
  callCount: number
  errorCount: number
  avgDurationMs: number
}

export interface TraceOverview {
  totalRuns: number
  completedRuns: number
  failedRuns: number
  cancelledRuns: number
  runningRuns: number
  totalInputTokens: number
  totalOutputTokens: number
  totalCacheRead: number
  totalCacheWrite: number
  cacheHitRate: number
  compactionCount: number
  toolCallCount: number
  toolErrorCount: number
  totalCost: number
  feedbackPositive: number
  feedbackNegative: number
  avgQuality?: number
  costAlert: TraceCostAlert
  avgDurationMs: number
  p95DurationMs: number
  topTools: TraceToolStatItem[]
}

export interface TraceRunSummary {
  id: string
  sessionId: string
  sessionTitle?: string
  status: string
  modelId: string
  modelConfigId?: string
  planMode?: boolean
  errorCode?: string
  durationMs: number
  spanCount: number
  modelCalls: number
  toolCalls: number
  compactions: number
  /** 全部模型调用的成本合计（USD），模型目录未配置单价时为 0。 */
  costTotal: number
  errorCount: number
  warningCount: number
  feedback?: number
  quality?: number
  usage?: TraceUsage
  createdAt: string
  updatedAt: string
}

export interface TraceRunList {
  items: TraceRunSummary[]
  total: number
}

export interface TraceSpan {
  id: string
  sessionId: string
  runId: string
  parentSpanId?: string
  seq: number
  turnIndex: number
  lane: TraceLane | string
  kind: TraceKind | string
  name: string
  status: TraceStatus | string
  startedAt: string
  endedAt?: string
  durationMs: number
  ttftMs?: number
  summary: string
  hasPayload: boolean
  attrs: Record<string, unknown>
  /** 上报级别，未上报时由后端按状态推导。 */
  level: TraceLevel | string
  statusMessage?: string
}

export interface TraceSession {
  sessionId: string
  sessionTitle: string
  runs: TraceRunSummary[]
  spans: TraceSpan[]
  scores: TraceScore[]
}

export interface TraceSpanPayload {
  spanId: string
  runId: string
  sessionId: string
  systemBlobHash?: string
  toolsBlobHash?: string
  systemPrompt?: unknown
  toolSchemas?: unknown
  payload: Record<string, unknown>
  byteSize: number
  truncated: boolean
}

export interface TraceRunFilterParams {
  sessionId?: string
  status?: string
  modelId?: string
  toolName?: string
  q?: string
  hasCompaction?: boolean
  hasError?: boolean
  hasWarning?: boolean
  feedback?: TraceFeedbackFilter
  limit?: number
  offset?: number
}

/** 当日模型成本与每日告警阈值；阈值为 0 表示未设置。 */
export interface TraceCostAlert {
  todayCost: number
  dailyCostWarning: number
  exceeded: boolean
}

/** 挂在 Run 或单个 Span 上的评分；spanId 为空表示评价整次 Run。 */
export interface TraceScore {
  id: string
  sessionId: string
  runId: string
  spanId?: string
  name: TraceScoreName | string
  value: number
  comment: string
  source: string
  createdAt: string
  updatedAt: string
}

export interface TraceScoreInput {
  runId: string
  spanId?: string
  name: TraceScoreName
  value: number
  comment: string
}

/** Trace 会话列表中的一行。 */
export interface TraceSessionSummary {
  sessionId: string
  title: string
  runCount: number
  failedRuns: number
  firstRunAt: string
  lastRunAt: string
  inputTokens: number
  outputTokens: number
  costTotal: number
  errorCount: number
  warningCount: number
  feedbackPositive: number
  feedbackNegative: number
}

export interface TraceSessionList {
  items: TraceSessionSummary[]
  total: number
}

/** 成本告警阈值（USD，0 表示不告警）。 */
export interface TraceSettings {
  runCostWarning: number
  dailyCostWarning: number
  version: number
}
