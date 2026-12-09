/** Trace / Span 结束状态枚举。 */
export const SPAN_STATUS = {
  OK: "ok",
  ERROR: "error",
  CANCELLED: "cancelled",
} as const

export type SpanStatus = (typeof SPAN_STATUS)[keyof typeof SPAN_STATUS]

export interface RunSpan {
  startChild(name: string, attrs?: Record<string, unknown>): RunSpan
  end(status?: SpanStatus, attrs?: Record<string, unknown>): void
}

export interface RunTracer {
  startTrace(runId: string, attrs?: Record<string, unknown>): RunSpan
}

const noopSpan: RunSpan = {
  startChild: () => noopSpan,
  end: () => {},
}

export const noopTracer: RunTracer = {
  startTrace: () => noopSpan,
}
