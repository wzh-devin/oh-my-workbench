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
  status: z
    .enum(["preparing", "running", "completed", "error", "interrupted"])
    .optional(),
})

const planStep = z.object({
  title: z.string(),
  status: z.enum([
    "pending",
    "in_progress",
    "completed",
    "failed",
    "unreported",
  ]),
})

/** 单次回复的用量：token 为全部模型调用累计，inputTokens 不含缓存；contextWindow 为 0 表示未知。 */
const usage = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  contextTokens: z.number(),
  contextWindow: z.number(),
  modelCalls: z.number(),
  /** 执行该回复的模型配置；切换模型后用于区分窗口与计量口径。 */
  modelConfigId: z.string().optional(),
})

/** 会话内全部回复的累计 token 消耗。 */
const sessionUsage = usage.omit({
  contextTokens: true,
  contextWindow: true,
  modelConfigId: true,
})

/** 全部会话的累计消耗与按执行模型拆分的构成，models 按总消耗降序。 */
const usageSummary = z.object({
  total: sessionUsage,
  models: z.array(
    sessionUsage.extend({
      modelConfigId: z.string(),
      modelId: z.string(),
      name: z.string(),
    })
  ),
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
  usage: usage.optional(),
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
  usage: sessionUsage.optional(),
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
      usage: usage.optional(),
    })
    .optional(),
})

const reasoningLevel = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
])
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
  /** 配置声明的上下文窗口；缺省表示未声明。 */
  contextWindow: z.number().optional(),
})

const providerSummary = z.object({
  id: z.string(),
  presetId: z.string(),
  name: z.string(),
})

export type ChatMessagePart = z.infer<typeof messagePart>
export type ChatPlanStep = z.infer<typeof planStep>
export type ChatMessage = z.infer<typeof message>
export type ChatUsage = z.infer<typeof usage>
export type ChatSessionUsage = z.infer<typeof sessionUsage>
export type ChatUsageSummary = z.infer<typeof usageSummary>
export type SessionDetail = z.infer<typeof detail>
export type ChatModel = z.infer<typeof model>
export type ChatProvider = z.infer<typeof providerSummary>
export type ChatStreamEvent = z.infer<typeof streamEvent>
const appSchema = z.object({
  catalogKey: z.string().optional(),
  id: z
    .string()
    .regex(/^(?:[a-z][a-z0-9_]*|app\.[a-z][a-z0-9-]{1,30}[a-z0-9])$/),
  name: z.string().min(1),
  href: z.string().regex(/^\/[a-z][a-z0-9_/-]*$/),
  summary: z.string(),
  keywords: z.string(),
  actions: z.array(
    z.object({ appMode: z.string().min(1), title: z.string().min(1) })
  ),
})
export type WorkbenchApp = z.infer<typeof appSchema>

export const MENTION_KIND = { APP: "app", SKILL: "skill", MCP: "mcp" } as const
export type MentionKind = (typeof MENTION_KIND)[keyof typeof MENTION_KIND]

/** Classifies an @ candidate by ID: the server reserves the sk/mc namespaces for skills and MCP servers. */
export function mentionKind(id: string): MentionKind {
  if (/^sk[0-9a-f]{16}$/.test(id)) return MENTION_KIND.SKILL
  if (/^mc[0-9a-f]{16}$/.test(id)) return MENTION_KIND.MCP
  return MENTION_KIND.APP
}
const extensionSchema = z.object({
  id: z.string().regex(/^(?:sk|mc)[0-9a-f]{16}$/),
  kind: z.enum(["skill", "mcp"]),
  name: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  source: z.string(),
  actions: z.array(
    z.object({ appMode: z.string().min(1), title: z.string().min(1) })
  ),
})

export type ChatMessageAttachment = {
  kind: "file" | "page" | "app"
  appId?: string
  sha256?: string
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
  /** 加载登录用户可引用的工作台应用目录。 */
  apps: (signal: AbortSignal) =>
    request("/chat/apps", z.array(appSchema), signal),
  /** 加载已安装且可用的技能与 MCP，映射为可 @ 引用的目录项；链接按 ID 唯一，用作引用键。 */
  extensions: async (signal: AbortSignal): Promise<WorkbenchApp[]> =>
    (await request("/chat/extensions", z.array(extensionSchema), signal)).map(
      (item) => ({
        id: item.id,
        name: item.title,
        href: `/agent/settings/plugins?ext=${item.id}`,
        summary: item.description,
        keywords: `${item.source} ${item.kind === "skill" ? "技能 skill" : "mcp"}`,
        // Action titles name the skill or server, since tool calls show them without their app.
        actions: item.actions.map((action) => ({
          appMode: action.appMode,
          title: `${item.title} · ${action.title}`,
        })),
      })
    ),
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
  /** Loads a cursor page scoped to the current archive filter and title search. */
  list: (
    cursor: string,
    signal: AbortSignal,
    archived = false,
    search = ""
  ) => {
    const params = new URLSearchParams()
    if (cursor) params.set("cursor", cursor)
    if (archived) params.set("archived", "true")
    if (search) params.set("search", search)
    const query = params.toString()
    return request(
      query ? `/sessions?${query}` : "/sessions",
      z.object({ items: z.array(session), nextCursor: z.string() }),
      signal
    )
  },
  archive: (sessionId: string, signal: AbortSignal) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}/archive`,
      session,
      signal,
      {
        method: "POST",
      }
    ),
  restore: (sessionId: string, signal: AbortSignal) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}/restore`,
      session,
      signal,
      {
        method: "POST",
      }
    ),
  remove: (sessionId: string, signal: AbortSignal) =>
    request(
      `/sessions/${encodeURIComponent(sessionId)}`,
      z.object({ deleted: z.boolean() }),
      signal,
      { method: "DELETE" }
    ),
  models: (signal: AbortSignal) =>
    request("/chat/models", z.array(model), signal),
  usage: (signal: AbortSignal) => request("/chat/usage", usageSummary, signal),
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
