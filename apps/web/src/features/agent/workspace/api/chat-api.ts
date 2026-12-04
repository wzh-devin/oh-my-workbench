import { z } from "zod"

const session = z.object({
  id: z.string().min(1),
  workspaceId: z.string().optional(),
  title: z.string(),
  archivedAt: z.string().optional(),
})
export type SessionSummary = z.infer<typeof session>

const messagePart = z.object({
  type: z.string(),
  text: z.string().optional(),
  name: z.string().optional(),
  path: z.string().optional(),
  href: z.string().optional(),
  mediaType: z.string().optional(),
  size: z.number().optional(),
  toolCallId: z.string().optional(),
  toolName: z.string().optional(),
  planStep: z.number().int().positive().optional(),
  argsJson: z.string().optional(),
  output: z.string().optional(),
  isError: z.boolean().optional(),
  status: z.enum(["preparing", "running", "completed", "error", "interrupted"]).optional(),
})

const planStep = z.object({
  title: z.string(),
  status: z.enum(["pending", "in_progress", "completed", "failed", "unreported"]),
})

const message = z.object({
  id: z.string(),
  runId: z.string(),
  messageSeq: z.string(),
  role: z.enum(["user", "assistant"]),
  status: z.string(),
  durationMs: z.number().optional(),
  isPlan: z.boolean().optional(),
  planSteps: z.array(planStep).optional(),
  errorCode: z.string().optional(),
  parts: z.array(messagePart),
})

const detail = z.object({
  session,
  messages: z.object({ items: z.array(message), nextCursor: z.string() }),
  activeRun: z
    .object({
      id: z.string(),
      status: z.string(),
      createdAt: z.string().optional(),
      planMode: z.boolean().optional(),
      pendingApproval: z
        .object({
          id: z.string(),
          toolCallId: z.string(),
          toolName: z.string(),
          argsJson: z.string().optional(),
        })
        .optional(),
    })
    .nullable(),
  snapshotSeq: z.string(),
  eventSeq: z.string().optional(),
  pendingPlanRunId: z.string().optional(),
})

const streamEvent = z.object({
  schemaVersion: z.number(),
  sessionId: z.string(),
  runId: z.string(),
  messageId: z.string().optional(),
  seq: z.string(),
  type: z.enum([
    "run.started",
    "message.delta",
    "tool.start",
    "tool.preparing",
    "tool.update",
    "tool.end",
    "tool.approval_required",
    "tool.approval_resolved",
    "plan.step",
    "run.completed",
    "run.failed",
    "run.cancelled",
    "run.interrupted",
  ]),
  data: z
    .object({
      text: z.string().optional(),
      finishReason: z.string().optional(),
      errorCode: z.string().optional(),
      durationMs: z.number().optional(),
      approvalId: z.string().optional(),
      toolCallId: z.string().optional(),
      toolName: z.string().optional(),
      argsJson: z.string().optional(),
      chunk: z.string().optional(),
      output: z.string().optional(),
      isError: z.boolean().optional(),
      planReady: z.boolean().optional(),
      step: z.number().int().positive().optional(),
      stepStatus: planStep.shape.status.optional(),
    })
    .optional(),
})

const reasoningLevel = z.enum(["off", "minimal", "low", "medium", "high", "xhigh"])
const reasoningCapability = z.object({
  levels: z.array(reasoningLevel),
  defaultLevel: reasoningLevel,
})

const model = z.object({
  id: z.string(),
  providerId: z.string().optional(),
  name: z.string(),
  modelId: z.string(),
  status: z.literal("ready"),
  reasoning: reasoningCapability.optional(),
})

const providerSummary = z.object({
  id: z.string(),
  presetId: z.string(),
  name: z.string(),
})

export type ChatMessagePart = z.infer<typeof messagePart>
export type ChatPlanStep = z.infer<typeof planStep>
export type ChatMessage = z.infer<typeof message>
export type SessionDetail = z.infer<typeof detail>
export type ChatModel = z.infer<typeof model>
export type ChatProvider = z.infer<typeof providerSummary>
export type ChatStreamEvent = z.infer<typeof streamEvent>
export type ChatMessageAttachment = {
  kind: "file" | "page"
  name: string
  path?: string
  href?: string
  mediaType?: string
  content?: string
  size?: number
}

export type ChatRunOptions = {
  attachments?: ChatMessageAttachment[]
  approvalMode?: "ask" | "auto" | "full"
  reasoningEffort?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh"
  planMode?: boolean
  planRunId?: string
  discardPlan?: boolean
}

/** 校验并解析服务端 SSE 推送的单条事件载荷。 */
export function parseStreamEvent(raw: string): ChatStreamEvent | null {
  try {
    const parsed = streamEvent.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  init?: RequestInit
) {
  const response = await fetch(`/api/agent${path}`, {
    signal,
    credentials: "same-origin",
    cache: "no-store",
    ...init,
  }).catch((cause: unknown) => {
    throw new Error("无法连接会话服务，请重试", { cause })
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const error = z.object({ message: z.string().min(1) }).safeParse(payload)
    throw new Error(error.success ? error.data.message : "会话请求失败，请重试")
  }
  const result = z
    .object({ code: z.literal(0), data: schema })
    .safeParse(payload)
  if (!result.success) throw new Error("会话响应格式错误，请重试")
  return result.data.data
}

export const chatApi = {
  create: (
    clientRequestId: string,
    signal: AbortSignal,
    workspaceId?: string
  ) =>
    request("/sessions/save", session, signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientRequestId,
        ...(workspaceId ? { workspaceId } : {}),
      }),
    }),
  list: (cursor: string, signal: AbortSignal, archived = false) => {
    const params = new URLSearchParams()
    if (cursor) params.set("cursor", cursor)
    if (archived) params.set("archived", "true")
    const query = params.toString()
    return request(
      query ? `/sessions?${query}` : "/sessions",
      z.object({ items: z.array(session), nextCursor: z.string() }),
      signal
    )
  },
  archive: (sessionId: string, signal: AbortSignal) =>
    request(`/sessions/${encodeURIComponent(sessionId)}/archive`, session, signal, {
      method: "POST",
    }),
  restore: (sessionId: string, signal: AbortSignal) =>
    request(`/sessions/${encodeURIComponent(sessionId)}/restore`, session, signal, {
      method: "POST",
    }),
  remove: (sessionId: string, signal: AbortSignal) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}`,
      z.object({ deleted: z.boolean() }),
      signal,
      { method: "DELETE" }
    ),
  models: (signal: AbortSignal) =>
    request("/chat/models", z.array(model), signal),
  providers: (signal: AbortSignal) =>
    request("/providers", z.array(providerSummary), signal),
  get: (sessionId: string, cursor: string, signal: AbortSignal) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}?${new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) })}`,
      detail,
      signal
    ),
  send: (
    sessionId: string,
    input: ChatRunOptions & {
      clientRequestId: string
      modelConfigId: string
      text: string
    },
    signal: AbortSignal
  ) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}/messages`,
      detail,
      signal,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }
    ),
  cancel: (sessionId: string, runId: string, signal: AbortSignal) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}/runs/${encodeURIComponent(runId)}/cancel`,
      z.object({ accepted: z.boolean() }),
      signal,
      { method: "POST" }
    ),
  resolveApproval: (
    sessionId: string,
    runId: string,
    approvalId: string,
    approved: boolean,
    signal?: AbortSignal,
    reason = ""
  ) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(approvalId)}`,
      z.object({ ok: z.boolean() }),
      signal ?? new AbortController().signal,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved, reason }),
      }
    ),
  /** 构造会话 SSE 事件流订阅地址，after 用于断线或首连时的事件游标定位。 */
  eventsUrl: (sessionId: string, after: string) =>
    `/api/agent/sessions/${encodeURIComponent(sessionId)}/events?${new URLSearchParams({ after })}`,
}
