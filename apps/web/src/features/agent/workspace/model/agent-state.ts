import { z } from "zod"
import {
  APP_TOOL,
  JOB_STATUS,
  MCP_TOOL,
  SKILL_TOOL,
  WORKSPACE_TOOL_NAME,
} from "@workbench/agent-tools/enums"
import type { ToolPart } from "@/components/ai-elements/tool"

/** 工具过程与审批卡共用显示名称。 */
export const TOOL_TITLES: Record<string, string> = {
  [APP_TOOL.LOAD]: "加载应用",
  [APP_TOOL.INSPECT]: "查询应用运行信息",
  [APP_TOOL.MANAGE]: "管理应用",
  [APP_TOOL.CREATE]: "创建应用",
  [APP_TOOL.PUBLISH]: "发布工作区应用",
  [APP_TOOL.CALL]: "调用应用操作",
  [SKILL_TOOL.LOAD]: "加载技能",
  [MCP_TOOL.SEARCH]: "查找 MCP 工具",
  [MCP_TOOL.CALL]: "调用 MCP 工具",
  [WORKSPACE_TOOL_NAME.DISCOVER]: "加载工作区工具",
  [WORKSPACE_TOOL_NAME.LOAD_SANDBOX]: "查看沙箱环境",
  [WORKSPACE_TOOL_NAME.READ]: "读取",
  [WORKSPACE_TOOL_NAME.READ_IMAGE]: "读取图片",
  [WORKSPACE_TOOL_NAME.SEARCH]: "搜索工作区",
  [WORKSPACE_TOOL_NAME.APPLY_PATCH]: "应用补丁",
  [WORKSPACE_TOOL_NAME.JOB]: "后台任务",
  [WORKSPACE_TOOL_NAME.LIST_FILES]: "列出目录",
  [WORKSPACE_TOOL_NAME.READ_FILE]: "读取文件",
  [WORKSPACE_TOOL_NAME.WRITE_FILE]: "写入文件",
  [WORKSPACE_TOOL_NAME.EDIT_FILE]: "编辑文件",
  [WORKSPACE_TOOL_NAME.DELETE_FILE]: "删除文件",
  [WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES]: "管理沙箱工具与依赖",
  [WORKSPACE_TOOL_NAME.RUN_COMMAND]: "执行命令",
  [WORKSPACE_TOOL_NAME.OFFICE_PARSE]: "解析文档",
}

export const REASONING_EFFORTS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number]

export const APPROVAL_MODES = ["ask", "auto", "full"] as const
export type ApprovalMode = (typeof APPROVAL_MODES)[number]

const referenceSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string().max(100),
    kind: z.literal("page"),
    appId: z.string().optional(),
    name: z.string().max(200),
    href: z
      .string()
      .max(2000)
      .regex(/^\/[a-z][a-z0-9_-]*(?:[/?]|$)/),
  }),
  z.object({
    id: z.string().max(100),
    kind: z.literal("file"),
    name: z.string().max(200),
    content: z.string().max(40000),
    mediaType: z.string().max(120).optional(),
    previewUrl: z.string().optional(),
    workspacePath: z.string().max(500).optional(),
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    size: z.number().int().nonnegative().optional(),
  }),
])

const steerItemSchema = z.object({
  id: z.string().max(100),
  text: z.string().max(8000),
})

export const AGENT_DRAFT_LIMIT = 8000

export const sessionSchema = z.object({
  id: z.string().max(100),
  title: z.string().max(80),
  saved: z.enum(["created", "opened"]).optional(),
  draft: z.string().max(AGENT_DRAFT_LIMIT),
  model: z.string().max(500),
  reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
  approvalMode: z.enum(APPROVAL_MODES).optional(),
  workspaceId: z.string().max(100).optional(),
  pinned: z.boolean().optional(),
  planMode: z.boolean().optional(),
  steerQueue: z.array(steerItemSchema).max(5).optional(),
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
        plan: z
          .object({
            title: z.string().max(200),
            summary: z.string().max(500),
            steps: z.array(z.string().max(200)).max(12),
            markdown: z.string().max(40000).optional(),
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
export type AgentSteerItem = z.infer<typeof steerItemSchema>
export type AgentSession = z.infer<typeof sessionSchema>
export type AgentMessage = AgentSession["messages"][number]
export type AgentState = z.infer<typeof workspaceSchema>

export const composerPreferencesSchema = sessionSchema
  .pick({ model: true, reasoningEffort: true, approvalMode: true })
  .partial()
export type ComposerPreferences = z.infer<typeof composerPreferencesSchema>

/** 按登录用户和会话隔离本机偏好，永久删除会话时使用同一个键清理。 */
export const composerPreferencesKey = (userId: string, sessionId: string) =>
  `workbench.agent.composer.${userId}.${sessionId}`

/** 面向后端接口的标准待审批请求结构，供审批确认卡片消费。 */
export type AgentApprovalRequest = {
  id: string
  title: string
  items: string[]
  approveLabel?: string
  rejectLabel?: string
}

/** 面向后端接口的标准工具调用输出结构，供工具结果渲染器消费。 */
export type AgentToolOutput = {
  entries?: string[]
  summary?: string
  issues?: number
  suggestion?: string
}

/** 面向后端接口的标准工具调用结构，供通用工具调用行组件消费。 */
export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS]
/** Labels describe the command at the time its tool call returned. */
export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  [JOB_STATUS.STARTING]: "启动中",
  [JOB_STATUS.RUNNING]: "已转入后台",
  [JOB_STATUS.PAUSED]: "已暂停",
  [JOB_STATUS.COMPLETED]: "成功",
  [JOB_STATUS.FAILED]: "失败",
  [JOB_STATUS.TIMED_OUT]: "已超时",
  [JOB_STATUS.INTERRUPTED]: "已中断",
  [JOB_STATUS.CANCELLED]: "已取消",
}

export type AgentToolCall = {
  id: string
  name: string
  title: string
  detail?: string
  /** 工具的完整原始入参，详情展示时再解析，保留准备阶段的未完整 JSON。 */
  argsJson?: string
  /** 执行命令类工具的完整原始命令，供终端卡片展示与复制。 */
  command?: string
  jobStatus?: JobStatus
  state: ToolPart["state"]
  appMode?: string
  uploadCompleted?: boolean
  corrected?: boolean
  /** 失败原因说明；为空时界面使用通用失败文案。 */
  error?: string
  output?: AgentToolOutput
  readFile?: { name: string; content: string; partial?: boolean }
  fileChange?: {
    oldFile: { name: string; contents: string }
    newFile: { name: string; contents: string }
  }
}

export const localSessionLimitReached = (state: AgentState) =>
  state.sessions.filter((session) => !session.saved).length >= 20

/** 保留统一运行态判断入口，后续接入流式工具与审批状态时在此收敛。 */
export const isAgentMessageRunning = (_message: AgentMessage) => false

/** 只用输入偏好初始化会话，消息、附件和计划模式保持独立。 */
export const createSession = (
  id: string,
  preferences: ComposerPreferences = {}
): AgentSession => ({
  id,
  title: "新任务",
  draft: "",
  model: preferences.model ?? "",
  reasoningEffort: preferences.reasoningEffort ?? "medium",
  approvalMode: preferences.approvalMode ?? "ask",
  references: [],
  messages: [],
  document: null,
})

export const DRAFT_SESSION_ID = "draft-new"

/** 空白草稿沿用当前账号最近的输入偏好，发送首条消息时再建会话。 */
export const initialWorkspace = (
  preferences?: ComposerPreferences
): AgentState => ({
  activeId: DRAFT_SESSION_ID,
  sessions: [createSession(DRAFT_SESSION_ID, preferences)],
})

type AgentAction =
  | { type: "create"; session: AgentSession }
  | {
      type: "branch"
      id: string
      messageId: string
      newId: string
    }
  | {
      type: "feedback"
      id: string
      messageId: string
      value?: "like" | "dislike"
    }
  | { type: "select" | "delete" | "pin"; id: string }
  | {
      type: "draft" | "document"
      id: string
      value: string
    }
  | { type: "preferences"; id: string; value: ComposerPreferences }
  | { type: "planMode"; id: string; value: boolean }
  | {
      type: "updatePlan"
      id: string
      messageId: string
      plan: NonNullable<AgentMessage["plan"]>
    }
  | { type: "steerEnqueue"; id: string; item: AgentSteerItem }
  | { type: "steerRemove" | "steerEdit"; id: string; itemId: string }
  | { type: "rename"; id: string; value: string }
  | { type: "attach"; id: string; reference: AgentReference }
  | { type: "detach"; id: string; referenceId: string }
  | { type: "clearReferences"; id: string }
  | { type: "restoreReferences"; id: string; references: AgentReference[] }

/** 按会话 ID 更新输入偏好、消息和附件，避免异步结果影响后来切换的会话。 */
export const agentReducer = (
  state: AgentState,
  action: AgentAction
): AgentState => {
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
    const document =
      index === source.messages.length - 1 ? source.document : null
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
    const remaining = state.sessions.filter(
      (session) => session.id !== action.id
    )
    const sessions = remaining.length
      ? remaining
      : [createSession(DRAFT_SESSION_ID)]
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
          return { ...session, draft: action.value.slice(0, AGENT_DRAFT_LIMIT) }
        case "preferences":
          return { ...session, ...action.value }
        case "pin":
          return { ...session, pinned: !session.pinned }
        case "planMode":
          return { ...session, planMode: action.value }
        case "updatePlan":
          return {
            ...session,
            messages: session.messages.map((message) =>
              message.id === action.messageId
                ? { ...message, plan: action.plan }
                : message
            ),
          }
        case "steerEnqueue": {
          const text = action.item.text.trim().slice(0, 8000)
          const queue = session.steerQueue ?? []
          if (!text || queue.length >= 5) return session
          return {
            ...session,
            draft: "",
            steerQueue: [...queue, { id: action.item.id, text }],
          }
        }
        case "steerRemove":
          return {
            ...session,
            steerQueue: (session.steerQueue ?? []).filter(
              (item) => item.id !== action.itemId
            ),
          }
        case "steerEdit": {
          const queue = session.steerQueue ?? []
          const target = queue.find((item) => item.id === action.itemId)
          if (!target) return session
          const nextDraft = session.draft.trim()
            ? `${target.text}\n${session.draft}`
            : target.text
          return {
            ...session,
            draft: nextDraft.slice(0, AGENT_DRAFT_LIMIT),
            steerQueue: queue.filter((item) => item.id !== action.itemId),
          }
        }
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
        case "clearReferences":
          return {
            ...session,
            references: [],
          }
        case "restoreReferences":
          return {
            ...session,
            references: action.references.slice(0, 8),
          }
      }
      return session
    }),
  }
}
