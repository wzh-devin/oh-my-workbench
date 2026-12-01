import { z } from "zod"
import {
  DEMO_CONTENT,
  DEMO_PHASES,
  DEMO_SCENARIOS,
  DEMO_TRANSITIONS,
  DEMO_STEP_MS,
  isDemoRunning,
  type DemoEvent,
  type DemoPhase,
  type DemoScenario,
} from "./agent-demo"

const PRESET_SESSIONS = [
  {
    id: "agent-demo-work",
    title: "邮件整理",
    scenario: "work",
    phase: "approval",
  },
  {
    id: "agent-demo-code",
    title: "代码审查",
    scenario: "code",
    phase: "approval",
  },
  {
    id: "agent-demo-retry",
    title: "失败与重试",
    scenario: "work",
    phase: "failed",
  },
] as const

const referenceSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string().max(100),
    kind: z.literal("page"),
    name: z.string().max(200),
    href: z
      .string()
      .max(2000)
      .regex(/^\/(todos|mail|notes|assets|workflows)(?:[/?]|$)/),
  }),
  z.object({
    id: z.string().max(100),
    kind: z.literal("file"),
    name: z.string().max(200),
    content: z.string().max(40000),
  }),
])

export const sessionSchema = z.object({
  id: z.string().max(100),
  title: z.string().max(80),
  saved: z.enum(["created", "opened"]).optional(),
  draft: z.string().max(8000),
  model: z.string().max(500),
  references: z.array(referenceSchema).max(8),
  messages: z
    .array(
      z.object({
        id: z.string().max(100),
        role: z.enum(["user", "assistant"]),
        text: z.string().max(8000),
        references: z.array(referenceSchema).max(8),
        feedback: z.enum(["like", "dislike"]).optional(),
        snapshot: z.boolean().optional(),
        demo: z
          .object({
            scenario: z.enum(DEMO_SCENARIOS),
            phase: z.enum(DEMO_PHASES),
            previousPhase: z.enum(DEMO_PHASES).optional(),
            changesApplied: z.boolean().optional(),
            elapsedMs: z
              .number()
              .int()
              .nonnegative()
              .max(Number.MAX_SAFE_INTEGER)
              .optional(),
            startedAt: z
              .number()
              .int()
              .nonnegative()
              .max(Number.MAX_SAFE_INTEGER)
              .optional(),
          })
          .optional(),
      })
    )
    .max(60),
  document: z
    .object({
      name: z.string().max(200),
      path: z.string().max(500).optional(),
      content: z.string().max(40000),
    })
    .nullable(),
})

export const workspaceSchema = z.object({
  sessions: z.array(sessionSchema),
  activeId: z.string().max(100),
})
export type AgentReference = z.infer<typeof referenceSchema>
export type AgentSession = z.infer<typeof sessionSchema>
export type AgentMessage = AgentSession["messages"][number]
export type AgentState = z.infer<typeof workspaceSchema>

export const localSessionLimitReached = (state: AgentState) =>
  state.sessions.filter((session) => !session.saved).length >= 20

/** 分支历史只用于阅读，不参与计时、审批或新一轮执行。 */
export const isAgentMessageRunning = (message: AgentMessage) =>
  !message.snapshot &&
  Boolean(message.demo && isDemoRunning(message.demo.phase))

export const AGENT_PAGES = {
  todos: { name: "待办", href: "/todos" },
  mail: { name: "邮箱", href: "/mail" },
  assets: { name: "资产", href: "/assets" },
  notes: { name: "记事本", href: "/notes" },
} as const

/** 新会话只携带用户显式选择的来源，不继承其他会话上下文。 */
export const createSession = (id: string): AgentSession => ({
  id,
  title: "新任务",
  draft: "",
  model: "",
  references: [],
  messages: [],
  document: null,
})

/** 预置交互使用本地数据，不执行实际业务操作。 */
export const createDemoSession = (
  id: string,
  scenario: DemoScenario,
  phase: DemoPhase = "approval",
  now?: number
): AgentSession => ({
  ...createSession(id),
  title: phase === "failed" ? "失败与重试" : DEMO_CONTENT[scenario].title,
  model: scenario === "code" ? "demo-code" : "demo-general",
  messages: [
    {
      id: `${id}-request`,
      role: "user",
      text: DEMO_CONTENT[scenario].request,
      references: [],
    },
    {
      id: `${id}-response`,
      role: "assistant",
      text: DEMO_CONTENT[scenario].summary,
      references: [],
      demo: {
        scenario,
        phase,
        changesApplied:
          scenario === "code" && phase === "complete" ? true : undefined,
        startedAt: isDemoRunning(phase) ? now : undefined,
        elapsedMs:
          DEMO_STEP_MS *
          (phase === "complete"
            ? 4
            : phase === "failed"
              ? 2
              : phase === "approval" ||
                  phase === "rejected" ||
                  phase === "writing"
                ? 3
                : 0),
      },
    },
  ],
  document:
    phase === "approval" || phase === "complete"
      ? DEMO_CONTENT[scenario].document
      : null,
})

/** 初始展示预置场景，其变更只保留在当前页面。 */
export const initialWorkspace = (): AgentState => ({
  activeId: "agent-demo-work",
  sessions: [
    ...PRESET_SESSIONS.map(({ id, title, scenario, phase }) => ({
      ...createDemoSession(id, scenario, phase),
      title,
    })),
  ],
})

type AgentAction =
  | { type: "create"; session: AgentSession }
  | {
      type: "branch"
      id: string
      messageId: string
      newId: string
      now?: number
    }
  | {
      type: "feedback"
      id: string
      messageId: string
      value?: "like" | "dislike"
    }
  | { type: "select" | "delete"; id: string }
  | { type: "draft" | "model" | "document"; id: string; value: string }
  | { type: "rename"; id: string; value: string }
  | { type: "attach"; id: string; reference: AgentReference }
  | { type: "detach"; id: string; referenceId: string }
  | {
      type: "send"
      id: string
      messageId: string
      responseId: string
      scenario: DemoScenario
      now?: number
    }
  | {
      type: "demo"
      id: string
      responseId: string
      event: Exclude<DemoEvent, "advance">
      now?: number
    }
  | { type: "advance"; now?: number }

/** 演示进度按消息定位；重复确认和已经停止的流程不会继续推进。 */
const transitionDemo = (
  session: AgentSession,
  event: DemoEvent,
  responseId?: string,
  now?: number
): AgentSession => {
  let changed = false
  let document = session.document
  const messages = session.messages.map((message) => {
    if (
      message.snapshot ||
      !message.demo ||
      (responseId && message.id !== responseId)
    )
      return message
    const phase = DEMO_TRANSITIONS[message.demo.phase][event]
    if (!phase) return message
    const elapsedMs =
      event === "retry"
        ? 0
        : (message.demo.elapsedMs ?? 0) +
          (isDemoRunning(message.demo.phase) &&
          message.demo.startedAt !== undefined &&
          now !== undefined
            ? Math.max(0, now - message.demo.startedAt)
            : 0)
    changed = true
    if ((phase === "approval" || phase === "complete") && !document)
      document = DEMO_CONTENT[message.demo.scenario].document
    return {
      ...message,
      ...(event === "retry" ? { feedback: undefined } : {}),
      demo: {
        ...message.demo,
        ...(phase === "complete" && message.demo.scenario === "code"
          ? { changesApplied: true }
          : {}),
        previousPhase: message.demo.phase,
        phase,
        elapsedMs,
        startedAt: isDemoRunning(phase) ? now : undefined,
      },
    }
  })
  return changed ? { ...session, messages, document } : session
}

/** 会话变更按 ID 定位，异步文件读取不会把内容附到后来切换的会话。 */
export const agentReducer = (
  state: AgentState,
  action: AgentAction
): AgentState => {
  if (action.type === "advance" || action.type === "demo") {
    const sessions = state.sessions.map((session) => {
      if (action.type === "advance")
        return transitionDemo(session, "advance", undefined, action.now)
      if (session.id !== action.id) return session
      if (
        action.event === "retry" &&
        session.messages.some(isAgentMessageRunning)
      )
        return session
      return transitionDemo(
        session,
        action.event,
        action.responseId,
        action.now
      )
    })
    return sessions.some((session, index) => session !== state.sessions[index])
      ? { ...state, sessions }
      : state
  }
  if (action.type === "create") {
    const existing = state.sessions.find(
      (item) => item.id === action.session.id
    )
    if (existing) return { ...state, activeId: existing.id }
    if (!action.session.saved && localSessionLimitReached(state)) return state
    return {
      sessions: [action.session, ...state.sessions],
      activeId: action.session.id,
    }
  }
  if (action.type === "branch") {
    const source = state.sessions.find((session) => session.id === action.id)
    const index =
      source?.messages.findIndex(
        (message) =>
          message.id === action.messageId && message.role === "assistant"
      ) ?? -1
    if (
      !source ||
      index < 0 ||
      localSessionLimitReached(state) ||
      state.sessions.some((session) => session.id === action.newId)
    )
      return state
    const history = source.messages.slice(0, index + 1)
    const documentMessage = history.find(
      (message) =>
        message.demo &&
        ["approval", "writing", "complete", "rejected"].includes(
          message.demo.phase
        )
    )
    const document =
      index === source.messages.length - 1
        ? source.document
        : documentMessage?.demo
          ? DEMO_CONTENT[documentMessage.demo.scenario].document
          : null
    const branch: AgentSession = {
      ...createSession(action.newId),
      title: `${source.title.slice(0, 74)} · 分支`,
      model: source.model,
      references: structuredClone(
        history
          .slice()
          .reverse()
          .find((message) => message.role === "user")?.references ?? []
      ),
      document: structuredClone(document),
      messages: history.map((message, position) => ({
        ...structuredClone(message),
        id: `${action.newId}-${position}`,
        snapshot: true,
        ...(message.demo
          ? {
              demo: {
                ...message.demo,
                elapsedMs:
                  (message.demo.elapsedMs ?? 0) +
                  (isAgentMessageRunning(message) &&
                  message.demo.startedAt !== undefined &&
                  action.now !== undefined
                    ? Math.max(0, action.now - message.demo.startedAt)
                    : 0),
                startedAt: undefined,
              },
            }
          : {}),
      })),
    }
    return { sessions: [branch, ...state.sessions], activeId: branch.id }
  }
  if (action.type === "select") {
    return state.sessions.some((session) => session.id === action.id)
      ? { ...state, activeId: action.id }
      : state
  }
  if (action.type === "delete") {
    const sessions = state.sessions.filter(
      (session) => session.id !== action.id
    )
    return {
      sessions,
      activeId:
        state.activeId === action.id ? (sessions[0]?.id ?? "") : state.activeId,
    }
  }
  return {
    ...state,
    sessions: state.sessions.map((session) => {
      if (session.id !== action.id) return session
      switch (action.type) {
        case "feedback":
          return {
            ...session,
            messages: session.messages.map((message) =>
              message.id === action.messageId && message.role === "assistant"
                ? { ...message, feedback: action.value }
                : message
            ),
          }
        case "draft":
          return { ...session, draft: action.value.slice(0, 8000) }
        case "model":
          return { ...session, model: action.value }
        case "rename":
          return { ...session, title: action.value.slice(0, 80) }
        case "document":
          return session.document
            ? {
                ...session,
                document: {
                  ...session.document,
                  content: action.value.slice(0, 40000),
                },
              }
            : session
        case "attach": {
          if (
            session.references.length >= 8 ||
            session.references.some(
              (reference) =>
                reference.kind === "page" &&
                action.reference.kind === "page" &&
                reference.href === action.reference.href
            )
          )
            return session
          return {
            ...session,
            references: [...session.references, action.reference],
          }
        }
        case "detach":
          return {
            ...session,
            references: session.references.filter(
              (reference) => reference.id !== action.referenceId
            ),
          }
        case "send": {
          if (session.saved) return session
          const text = session.draft.trim()
          if (!text || session.messages.length > 58) return session
          if (session.messages.some(isAgentMessageRunning)) return session
          const previous = transitionDemo(
            session,
            "stop",
            undefined,
            action.now
          )
          return {
            ...previous,
            title: session.messages.length ? session.title : text.slice(0, 32),
            draft: "",
            messages: [
              ...previous.messages,
              {
                id: action.messageId,
                role: "user",
                text,
                references: session.references,
              },
              {
                id: action.responseId,
                role: "assistant",
                text: DEMO_CONTENT[action.scenario].summary,
                references: [],
                demo: {
                  scenario: action.scenario,
                  phase: "planning",
                  elapsedMs: 0,
                  startedAt: action.now,
                },
              },
            ],
          }
        }
      }
      return session
    }),
  }
}
