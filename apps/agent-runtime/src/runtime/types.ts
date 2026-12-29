import type {
  ActionInvoker,
  AppToolConnection,
  McpToolConnection,
  SkillToolConnection,
  WorkspaceToolsConfig,
} from "@workbench/agent-tools"
import type { ModelSnapshot } from "../providers/types.ts"
import type { TraceSpanFrame } from "./observability.ts"

export const RUN_EVENT_SCHEMA_VERSION = 1

/** 上下文消息角色。 */
export const RUN_CONTEXT_ROLE = {
  USER: "user",
  ASSISTANT: "assistant",
} as const

/** 上下文消息片段类型：文本，以及历史轮次中的工具调用摘录。 */
export const RUN_CONTEXT_PART_TYPE = {
  TEXT: "text",
  TOOL_CALL: "tool_call",
} as const

/** 历史助手消息的终态；非 completed 的轮次在上下文中标注为未完成。 */
export const RUN_CONTEXT_STATUS = {
  COMPLETED: "completed",
} as const

/** Runtime 对外发布的事件类型（包含生命周期事件与流式增量事件）。 */
export const RUN_EVENT_TYPE = {
  STARTED: "started",
  TEXT_DELTA: "text_delta",
  MESSAGE_END: "message_end",
  USAGE: "usage",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
  TOOL_START: "tool_start",
  PLAN_STEP: "plan_step",
  TOOL_UPDATE: "tool_update",
  TOOL_END: "tool_end",
} as const

/** Agent Loop 返回的终态结果枚举（仅包含最终结局，不含过程事件）。 */
export const RUN_RESULT_STATUS = {
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const

/** 对外暴露的标准化失败错误码。 */
export const RUN_FAILURE_CODE = {
  EXECUTION_FAILED: "EXECUTION_FAILED",
  UPSTREAM_ERROR: "UPSTREAM_ERROR",
  TIMEOUT: "RUN_TIMEOUT",
  /** 当前输入本身已超出模型上下文窗口，裁剪历史也无法容纳。 */
  CONTEXT_TOO_LARGE: "CONTEXT_TOO_LARGE",
} as const

/** Run 入口校验与调度层的错误分类。 */
export const RUN_ERROR_KIND = {
  INVALID: "invalid",
  BUSY: "busy",
  UNAVAILABLE: "unavailable",
} as const

/** 触发内部 AbortController 中止的原因标识。 */
export const RUN_ABORT_REASON = {
  CANCELLED: "cancelled",
  TRANSPORT: "transport",
  DEADLINE: "deadline",
} as const

export type RunErrorKind = (typeof RUN_ERROR_KIND)[keyof typeof RUN_ERROR_KIND]

const errorMessages: Record<RunErrorKind, string> = {
  [RUN_ERROR_KIND.INVALID]: "运行请求无效",
  [RUN_ERROR_KIND.BUSY]: "会话已有正在执行的任务",
  [RUN_ERROR_KIND.UNAVAILABLE]: "模型运行服务暂不可用",
}

/** 业务调度层可预期错误（入口参数无效、并发占用、服务停机等）。 */
export class RunError extends Error {
  readonly kind: RunErrorKind

  constructor(kind: RunErrorKind) {
    super(errorMessages[kind])
    this.name = "RunError"
    this.kind = kind
  }
}

/** 传输层写入事件失败时抛出的内部异常，用于触发上游及时中止。 */
export class RunTransportError extends Error {
  constructor() {
    super("运行事件无法发送")
    this.name = "RunTransportError"
  }
}

/** 上下文片段；tool* 字段仅在 type 为 tool_call 时有效，参数与输出已由 Go 截为有界摘录；appId 标记用户消息中的应用引用。 */
export type RunContextPart = {
  type: string
  text: string
  appId?: string
  toolName?: string
  argsJson?: string
  output?: string
  isError?: boolean
  toolStatus?: string
}

/** 上下文消息；status 为历史助手消息的终态，当前输入与旧版 Go 不提供时为空。 */
export type RunContextMessage = {
  messageId: string
  /** 会话消息序号，用于定位压缩检查点；旧版 Go 不提供时为 0。 */
  seq: number
  role: string
  status?: string
  parts: RunContextPart[]
}

/** 会话压缩检查点：seq ≤ summarySeq 的消息由 summary 代替，seq ≤ maskSeq 的工具输出不再发给模型。两个边界只会前移。 */
export type ContextCheckpoint = {
  summarySeq: number
  summary: string
  maskSeq: number
}

/** Granted operations for discovery, independent of the conversation's executable tools. */
export type AppDirectoryEntry = {
  appId: string
  name: string
  operations: string[]
}

/** A platform tool whose implementation and target scope stay in Go. */
type PlatformTool = {
  appMode: string
  description: string
  parametersJson: string
  invoke: ActionInvoker
}

export type RunInput = {
  runId: string
  sessionId: string
  userMessageId: string
  assistantMessageId: string
  model: ModelSnapshot
  context: RunContextMessage[]
  promptVersion?: string
  planMode?: boolean
  planSteps?: string[]
  deadlineUnixMs: number
  workspace?: WorkspaceToolsConfig
  appDirectory?: AppDirectoryEntry[]
  /** Read-only inventory of the bound workspace, independent of the command lease. */
  sandboxInventory?: PlatformTool
  /** App Center diagnostics are available even when business operations are offline. */
  appInspection?: PlatformTool
  /** Management is bound separately from diagnostics and never offered in plan mode. */
  appManagement?: PlatformTool
  appCreation?: PlatformTool
  appPublication?: PlatformTool
  awaitAppPublication?: boolean
  /** 会话引用过且本轮可执行的应用。 */
  apps?: AppToolConnection
  /** 全部已安装的技能，模型可自行加载。 */
  skills?: SkillToolConnection
  /** 全部有已授权工具的 MCP 服务。 */
  mcp?: McpToolConnection
  /** 会话当前的压缩检查点；Go 只发送 summarySeq 之后的历史。 */
  checkpoint?: ContextCheckpoint
  /** 会话上一次同模型调用的真实上下文 token（提示 + 输出）；0 表示未知。 */
  lastContextTokens?: number
  /** 旁路上报 Trace Span 控制帧；写入失败不得中断 Run。 */
  emitTraceSpan?: (span: TraceSpanFrame) => void
  /** Go 的历史安全上限截掉了更早的消息，需要立即建立摘要检查点。 */
  historyTruncated?: boolean
  /** 持久化本次 Run 移动后的检查点。 */
  saveCheckpoint?: (checkpoint: ContextCheckpoint) => Promise<void>
}

export type RunUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** 本次 Run 的压缩窗口（token）：上下文窗口扣除输出上限，并封顶在压缩上限内；0 表示配置未声明（未知）。 */
  contextWindow: number
}

/** Agent Loop 运行中产出的增量/阶段事件载荷。 */
export type RunPayload =
  | { type: typeof RUN_EVENT_TYPE.TEXT_DELTA; partIndex: number; text: string }
  | { type: typeof RUN_EVENT_TYPE.MESSAGE_END }
  | { type: typeof RUN_EVENT_TYPE.USAGE; usage: RunUsage }
  | {
      type: typeof RUN_EVENT_TYPE.TOOL_START
      toolCallId: string
      toolName: string
      argsJson: string
      preparing?: boolean
    }
  | { type: typeof RUN_EVENT_TYPE.PLAN_STEP; step: number; status: string }
  | {
      type: typeof RUN_EVENT_TYPE.TOOL_UPDATE
      toolCallId: string
      toolName: string
      chunk: string
    }
  | {
      type: typeof RUN_EVENT_TYPE.TOOL_END
      toolCallId: string
      toolName: string
      output: string
      isError: boolean
    }

/** 单次 Run 结束时对外发布的终态事件载荷。 */
export type TerminalRunEvent =
  | { type: typeof RUN_EVENT_TYPE.COMPLETED; finishReason: string }
  | { type: typeof RUN_EVENT_TYPE.FAILED; code: string; message: string }
  | { type: typeof RUN_EVENT_TYPE.CANCELLED }

/** Runtime 向传输层发布的完整有序事件（含生命周期事件与流式增量）。 */
export type RunEvent = {
  schemaVersion: number
  runId: string
  runtimeSeq: number
} & ({ type: typeof RUN_EVENT_TYPE.STARTED } | RunPayload | TerminalRunEvent)

/** Agent Loop 执行器返回的最终结果。 */
export type RunResult =
  | { status: typeof RUN_RESULT_STATUS.COMPLETED; finishReason: string }
  | { status: typeof RUN_RESULT_STATUS.FAILED; code: string; message: string }
  | { status: typeof RUN_RESULT_STATUS.CANCELLED }

export type RunLoopExecutor = (
  input: RunInput,
  signal: AbortSignal,
  emit: (payload: RunPayload) => Promise<void>
) => Promise<RunResult>

export type AgentRuntime = {
  executeRun(
    input: RunInput,
    transportSignal: AbortSignal,
    publish: (event: RunEvent) => Promise<void>
  ): Promise<void>
  cancelRun(runId: string): boolean
  dispose(): void
}
