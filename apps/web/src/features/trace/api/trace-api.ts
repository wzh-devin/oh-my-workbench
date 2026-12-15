import type {
  TraceOverview,
  TraceScore,
  TraceScoreInput,
  TraceSessionList,
  TraceSettings,
  TraceRunFilterParams,
  TraceRunList,
  TraceSession,
  TraceSpan,
  TraceSpanPayload,
} from "../types/trace"

const PAYLOAD_CACHE_LIMIT = 48
const payloadCache = new Map<string, TraceSpanPayload>()
const payloadInflight = new Map<string, Promise<TraceSpanPayload>>()

/** 写入 LRU 缓存，保证反复切换 Span 时零延迟瞬开。 */
function cachePayload(spanId: string, value: TraceSpanPayload) {
  if (payloadCache.has(spanId)) payloadCache.delete(spanId)
  payloadCache.set(spanId, value)
  if (payloadCache.size > PAYLOAD_CACHE_LIMIT) {
    const oldest = payloadCache.keys().next().value
    if (oldest !== undefined) payloadCache.delete(oldest)
  }
}

/** 请求 Trace 接口并解包统一响应；传入 body 时以 JSON POST 发送。 */
async function requestJson<T>(
  path: string,
  signal?: AbortSignal,
  body?: unknown
): Promise<T> {
  const response = await fetch(`/api/agent/traces${path}`, {
    signal,
    credentials: "same-origin",
    cache: "no-store",
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  }).catch((cause: unknown) => {
    throw new Error("无法连接 Trace 服务，请重试", { cause })
  })
  const result: unknown = await response.json().catch(() => null)
  if (
    !response.ok ||
    !result ||
    typeof result !== "object" ||
    !("code" in result) ||
    result.code !== 0 ||
    !("data" in result)
  ) {
    const message =
      result &&
      typeof result === "object" &&
      "message" in result &&
      typeof result.message === "string"
        ? result.message
        : "Trace 请求失败，请重试"
    throw new Error(message)
  }
  return result.data as T
}

export const traceApi = {
  /** 拉取全局 Trace 看板聚合指标。 */
  overview: (days: number, signal?: AbortSignal) =>
    requestJson<TraceOverview>(
      days > 0 ? `/overview?days=${days}` : "/overview",
      signal
    ),

  /** 按筛选条件分页拉取跨会话 Run 列表。 */
  listRuns: (params: TraceRunFilterParams, signal?: AbortSignal) => {
    const query = new URLSearchParams()
    if (params.sessionId) query.set("sessionId", params.sessionId)
    if (params.status) query.set("status", params.status)
    if (params.modelId) query.set("modelId", params.modelId)
    if (params.toolName) query.set("toolName", params.toolName)
    if (params.q) query.set("q", params.q)
    if (params.hasCompaction) query.set("hasCompaction", "true")
    if (params.hasError) query.set("hasError", "true")
    if (params.hasWarning) query.set("hasWarning", "true")
    if (params.feedback) query.set("feedback", params.feedback)
    if (params.limit) query.set("limit", String(params.limit))
    if (params.offset) query.set("offset", String(params.offset))
    const qs = query.toString()
    return requestJson<TraceRunList>(qs ? `/runs?${qs}` : "/runs", signal)
  },

  /** 按最近执行倒序分页拉取会话级汇总。 */
  listSessions: (
    params: { q?: string; limit?: number; offset?: number },
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams()
    if (params.q) query.set("q", params.q)
    if (params.limit) query.set("limit", String(params.limit))
    if (params.offset) query.set("offset", String(params.offset))
    const qs = query.toString()
    return requestJson<TraceSessionList>(
      qs ? `/sessions?${qs}` : "/sessions",
      signal
    )
  },

  /** 新增或修改一条评分（同一目标与评分名覆盖）。 */
  saveScore: (input: TraceScoreInput) =>
    requestJson<TraceScore>("/scores/save", undefined, input),

  /** 删除一条评分。 */
  deleteScore: (id: string) =>
    requestJson<{ ok: boolean }>("/scores/delete", undefined, { id }),

  /** 读取成本告警阈值。 */
  getSettings: (signal?: AbortSignal) =>
    requestJson<TraceSettings>("/settings", signal),

  /** 保存成本告警阈值。 */
  saveSettings: (input: TraceSettings) =>
    requestJson<TraceSettings>("/settings/save", undefined, input),

  /** 拉取单个会话的全部 Run 摘要与轻量 Span 时间线。 */
  getSession: (sessionId: string, signal?: AbortSignal) =>
    requestJson<TraceSession>(`/sessions/${sessionId}`, signal),

  /** 读取缓存中的 Span 载荷；未命中时返回 undefined。 */
  getCachedPayload: (spanId: string) => payloadCache.get(spanId),

  /** 按需拉取单个 Span 的完整载荷（带 LRU 缓存与并发去重）。 */
  getSpanPayload: async (
    spanId: string,
    signal?: AbortSignal
  ): Promise<TraceSpanPayload> => {
    const cached = payloadCache.get(spanId)
    if (cached) {
      cachePayload(spanId, cached)
      return cached
    }
    const existing = payloadInflight.get(spanId)
    if (existing) return existing
    const promise = requestJson<TraceSpanPayload>(
      `/spans/${spanId}/payload`,
      signal
    )
      .then((data) => {
        cachePayload(spanId, data)
        return data
      })
      .finally(() => {
        payloadInflight.delete(spanId)
      })
    payloadInflight.set(spanId, promise)
    return promise
  },

  /** 静默预取相邻 Span 的载荷，提升键盘上下切换顺滑度。 */
  prefetchSpanPayload: (spanId: string) => {
    if (payloadCache.has(spanId) || payloadInflight.has(spanId)) return
    void traceApi.getSpanPayload(spanId).catch(() => {})
  },

  /** 订阅指定会话的实时 Trace SSE 流，返回取消订阅函数。 */
  subscribeSession: (
    sessionId: string,
    onSpan: (span: TraceSpan) => void,
    onError?: () => void
  ): (() => void) => {
    const source = new EventSource(
      `/api/agent/traces/sessions/${sessionId}/events`,
      { withCredentials: true }
    )
    const handleSpan = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as TraceSpan
        if (parsed && typeof parsed.id === "string") {
          onSpan(parsed)
        }
      } catch {
        // 忽略格式异常帧，保持流不断开。
      }
    }
    source.addEventListener("trace.span", handleSpan as EventListener)
    source.onerror = () => {
      onError?.()
    }
    return () => {
      source.removeEventListener("trace.span", handleSpan as EventListener)
      source.close()
    }
  },
}
