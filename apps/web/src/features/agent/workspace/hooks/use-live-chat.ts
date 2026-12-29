import { useEffect, useEffectEvent, useRef, useState } from "react"
import {
  APP_TOOL,
  currentToolName,
  WORKSPACE_TOOL_NAME,
  PACKAGE_MANAGER,
} from "@workbench/agent-tools/enums"
import {
  chatApi,
  parseStreamEvent,
  type ChatMessage,
  type ChatMessagePart,
  type ChatModel,
  type ChatProvider,
  type ChatRunOptions,
  type ChatSessionUsage,
  type ChatStreamEvent,
  type SessionDetail,
} from "../api/chat-api"
import { useAppNavigation } from "@/features/subapps/model/navigation"
import { TOOL_TITLES, type AgentApprovalRequest } from "../model/agent-state"

type PendingApprovalState = AgentApprovalRequest & {
  appMode?: string
  targetCount?: number
  runId: string
  toolCallId: string
}

type LiveState = {
  sessionId: string
  workspaceId: string
  title: string
  messages: ChatMessage[]
  // Use epoch milliseconds for durations that can span a disconnect and a server snapshot.
  runStartedAtByMessage: Record<string, number>
  durationMsByMessage: Record<string, number>
  pendingApproval: PendingApprovalState | null
  pendingPlanRunId: string | null
  activeRun: SessionDetail["activeRun"]
  /** 会话累计用量：快照提供已结束 Run 的合计，之后的终态事件逐次累加。 */
  sessionUsage: ChatSessionUsage | null
  snapshotSeq: string
  eventSeq: string
  nextCursor: string
  loading: boolean
  loadingOlder: boolean
  sending: boolean
  error: string
}

const empty: LiveState = {
  sessionId: "",
  workspaceId: "",
  title: "",
  messages: [],
  runStartedAtByMessage: {},
  durationMsByMessage: {},
  pendingApproval: null,
  pendingPlanRunId: null,
  activeRun: null,
  sessionUsage: null,
  snapshotSeq: "0",
  eventSeq: "0",
  nextCursor: "",
  loading: false,
  loadingOlder: false,
  sending: false,
  error: "",
}

const textOf = (message: ChatMessage) =>
  message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n")

function hydrateDurations(
  messages: ChatMessage[],
  baseDurations: Record<string, number>
) {
  let durationMsByMessage = baseDurations
  for (const item of messages) {
    if (typeof item.durationMs === "number" && item.durationMs > 0) {
      if (durationMsByMessage === baseDurations) {
        durationMsByMessage = { ...baseDurations }
      }
      durationMsByMessage[item.id] = item.durationMs
    }
  }
  return durationMsByMessage
}

/** 安装已覆盖到 eventSeq 的一致快照，忽略晚到的旧响应。 */
function mergeDetail(previous: LiveState, data: SessionDetail): LiveState {
  const eventSeq = data.eventSeq ?? previous.eventSeq
  if (
    BigInt(data.snapshotSeq) < BigInt(previous.snapshotSeq) ||
    BigInt(eventSeq) < BigInt(previous.eventSeq)
  )
    return previous
  const latest = data.messages.items
  const first = latest[0]
  const olderLoaded =
    first &&
    previous.messages.some(
      (item) =>
        !item.runId.startsWith("pending:") &&
        BigInt(item.messageSeq) < BigInt(first.messageSeq)
    )
  const byId = new Map(
    previous.messages
      .filter((item) => !item.runId.startsWith("pending:"))
      .map((item) => [item.id, item])
  )
  for (const item of latest) {
    byId.set(item.id, item)
  }
  const mergedMessages = [...byId.values()].sort((a, b) =>
    BigInt(a.messageSeq) < BigInt(b.messageSeq) ? -1 : 1
  )
  const activeRun = data.activeRun
  const approval = activeRun?.pendingApproval

  const durationMsByMessage = hydrateDurations(
    latest,
    previous.durationMsByMessage
  )

  // Date.now() 仅在恢复会话和接收事件时记录运行耗时，与服务端时间戳使用相同单位。
  let runStartedAtByMessage = previous.runStartedAtByMessage
  if (activeRun) {
    const activeAssistant = mergedMessages.find(
      (item) => item.runId === activeRun.id && item.role === "assistant"
    )
    if (activeAssistant && !runStartedAtByMessage[activeAssistant.id]) {
      const parsedStart = activeRun.createdAt
        ? Date.parse(activeRun.createdAt)
        : Number.NaN
      runStartedAtByMessage = {
        ...runStartedAtByMessage,
        [activeAssistant.id]: Number.isFinite(parsedStart)
          ? parsedStart
          : Date.now(),
      }
    }
  }

  return {
    ...previous,
    workspaceId: data.session.workspaceId ?? "",
    title: data.session.title,
    messages: mergedMessages,
    runStartedAtByMessage,
    durationMsByMessage,
    activeRun,
    pendingApproval: approval ? formatApproval(activeRun.id, approval) : null,
    pendingPlanRunId: data.pendingPlanRunId ?? null,
    sessionUsage: data.usage ?? null,
    snapshotSeq: data.snapshotSeq,
    eventSeq,
    nextCursor: olderLoaded ? previous.nextCursor : data.messages.nextCursor,
    loading: false,
    error: "",
  }
}

const STREAM_EVENT_TYPES = [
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
] as const

/** 业务字段只在审批卡中本地化，未知字段保留协议名。 */
const approvalFields: Record<string, string> = {
  application: "应用",
  operation: "操作",
  configNumber: "配置快照编号",
  revision: "源码版本",
  scopes: "生效权限",
  envKeys: "变更的环境变量",
  template: "应用模板",
  projectRoot: "工作区目录",
  egress: "网络出口",
  resources: "资源配额",
  actionMode: "操作标识",
  deployment: "部署编号",
  fields: "参数数量",
  attachment: "附件序号",
  attachments: "上传附件",
  id: "记录",
  version: "版本",
  title: "标题",
  dueDate: "截止日期",
  done: "完成",
  sourceMailId: "来源邮件",
  listId: "清单",
  read: "已读",
  starred: "星标",
  archived: "归档",
  name: "名称",
  selectedItems: "已选记录",
  items: "目标",
  targets: "目标",
  action: "操作",
  priority: "优先级",
  plannedFor: "计划日期",
  tags: "标签",
  noteLength: "备注字数",
  accountId: "账号",
  enabled: "启用",
  favorite: "收藏",
  locked: "加锁",
  scope: "范围",
  ids: "记录",
  parentId: "父目录",
  connectionId: "存储",
}

/** 按结构化参数生成审批文案，展示名称仅用于渲染。 */
function formatApproval(
  runId: string,
  approval: {
    id: string
    toolCallId: string
    toolName?: string
    argsJson?: string
  }
): PendingApprovalState {
  const toolName = currentToolName(approval.toolName ?? "tool")
  const label = TOOL_TITLES[toolName] ?? toolName
  let title = `确认${label}`
  let items = [label]
  let appMode: string | undefined
  let targetCount: number | undefined
  try {
    const args = JSON.parse(approval.argsJson ?? "{}") as Record<
      string,
      unknown
    >
    if (toolName === WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES) {
      title = `安装 ${args.name} ${args.version}？`
      items = [
        ...(typeof args.reason === "string" && args.reason.trim()
          ? [args.reason.trim()]
          : []),
        `通过 ${args.manager} 安装`,
        args.manager === PACKAGE_MANAGER.MISE ||
        args.manager === PACKAGE_MANAGER.APT
          ? "供当前工作区后续命令使用"
          : `项目 /workspace/${args.project ?? ""}`,
        args.manager === PACKAGE_MANAGER.NPM
          ? "将更新 npm 项目依赖清单和锁文件"
          : args.manager === PACKAGE_MANAGER.PIP
            ? "使用项目的 .venv 虚拟环境"
            : args.manager === PACKAGE_MANAGER.APT
              ? "在工作区解包 Linux 软件和依赖，不修改系统目录"
              : "同一工具可保留多个版本",
      ]
    } else if (
      toolName === WORKSPACE_TOOL_NAME.DELETE_FILE &&
      Array.isArray(args.paths)
    ) {
      items = [
        `删除 ${args.paths.length} 项；${args.recursive === true ? "递归删除目录及其内容" : "仅删除文件和空目录"}`,
        ...args.paths.map((path) => String(path)),
      ]
    } else if (
      toolName === WORKSPACE_TOOL_NAME.APPLY_PATCH &&
      typeof args.patch === "string"
    ) {
      items = [args.patch]
    } else if (toolName === WORKSPACE_TOOL_NAME.EDIT_FILE) {
      items = [
        `文件：${args.path}`,
        `原文：${args.oldText}`,
        `替换为：${args.newText}`,
        `版本：${args.version}`,
      ]
    } else if (
      typeof args.appMode === "string" &&
      args.appPreview &&
      typeof args.appPreview === "object"
    ) {
      appMode = args.appMode
      items = Object.entries(args.appPreview).flatMap(([field, value]) => {
        if (Array.isArray(value)) {
          if (["items", "selectedItems", "targets", "ids"].includes(field)) {
            targetCount = value.length
          }
          return [
            `${approvalFields[field] ?? field}（${value.length}）`,
            ...value.map((item) =>
              typeof item === "string" ? item : JSON.stringify(item)
            ),
          ]
        }
        const display =
          field === "dueDate" && value === "today"
            ? "今天"
            : field === "dueDate" && value === "tomorrow"
              ? "明天"
              : typeof value === "boolean"
                ? value
                  ? "是"
                  : "否"
                : String(value)
        return `${approvalFields[field] ?? field}：${display}`
      })
      if (args.sensitive === true) items.unshift("正文将发送给当前模型")
    } else if (typeof args.command === "string") {
      items = [args.command]
    } else if (typeof args.path === "string") {
      items = [`文件：${args.path}`]
    }
  } catch {
    // 保留原始参数供用户检查，不能将损坏参数显示成一个无范围的操作。
    items = [approval.argsJson || label]
  }
  return {
    id: approval.id,
    appMode,
    targetCount,
    runId,
    toolCallId: approval.toolCallId,
    title,
    items,
    approveLabel: "允许执行",
    rejectLabel: "拒绝",
  }
}

function resolveAssistantMessageId(
  messages: ChatMessage[],
  event: ChatStreamEvent
): string {
  if (event.messageId) return event.messageId
  const matched = messages.find(
    (item) => item.runId === event.runId && item.role === "assistant"
  )
  return matched?.id ?? event.runId
}

/** 按 seq 顺序去重并归并单条 SSE 事件，实时更新流式文本与 Run 状态。 */
function applyStreamEvent(
  previous: LiveState,
  event: ChatStreamEvent
): LiveState {
  if (
    previous.sessionId !== event.sessionId ||
    BigInt(event.seq) <= BigInt(previous.eventSeq)
  ) {
    return previous
  }
  const base = { ...previous, eventSeq: event.seq }
  const activeRun = {
    ...(previous.activeRun?.id === event.runId ? previous.activeRun : null),
    id: event.runId,
    status: "running",
  }

  if (event.type === "run.started") {
    const messageId = resolveAssistantMessageId(previous.messages, event)
    return {
      ...base,
      runStartedAtByMessage: previous.runStartedAtByMessage[messageId]
        ? previous.runStartedAtByMessage
        : { ...previous.runStartedAtByMessage, [messageId]: Date.now() },
      activeRun,
    }
  }

  if (event.type === "message.delta") {
    const delta = event.data?.text ?? ""
    if (!delta) return base
    const messageId = resolveAssistantMessageId(previous.messages, event)
    const messages = previous.messages.map((item) => {
      const matched =
        (event.messageId && item.id === event.messageId) ||
        (item.runId === event.runId && item.role === "assistant")
      if (!matched) return item
      const last = item.parts[item.parts.length - 1]
      const nextParts: ChatMessagePart[] =
        last?.type === "text"
          ? [
              ...item.parts.slice(0, -1),
              { ...last, text: (last.text ?? "") + delta },
            ]
          : [...item.parts, { type: "text", text: delta }]
      return {
        ...item,
        status: "streaming",
        parts: nextParts,
      }
    })
    return {
      ...base,
      messages,
      runStartedAtByMessage: previous.runStartedAtByMessage[messageId]
        ? previous.runStartedAtByMessage
        : { ...previous.runStartedAtByMessage, [messageId]: Date.now() },
      activeRun,
    }
  }

  if (
    event.type === "tool.preparing" ||
    event.type === "tool.start" ||
    event.type === "tool.update" ||
    event.type === "tool.end"
  ) {
    const toolCallId = event.data?.toolCallId
    if (!toolCallId) return base
    const messageId = resolveAssistantMessageId(previous.messages, event)
    const toolName = event.data?.toolName ?? "tool"

    const messages = previous.messages.map((item) => {
      const matched =
        (event.messageId && item.id === event.messageId) ||
        (item.runId === event.runId && item.role === "assistant")
      if (!matched) return item
      const existingIdx = item.parts.findIndex(
        (part) => part.type === "tool_call" && part.toolCallId === toolCallId
      )
      const existing = existingIdx >= 0 ? item.parts[existingIdx] : undefined
      let nextPart: ChatMessagePart
      if (event.type === "tool.preparing") {
        if (existing) return item
        nextPart = {
          type: "tool_call",
          toolCallId,
          toolName,
          status: "preparing",
        }
      } else if (event.type === "tool.start") {
        nextPart = {
          type: "tool_call",
          toolCallId,
          toolName,
          argsJson: event.data?.argsJson ?? existing?.argsJson,
          output: existing?.output,
          status: "running",
        }
      } else if (event.type === "tool.update") {
        const chunk = event.data?.chunk ?? ""
        nextPart = {
          type: "tool_call",
          toolCallId,
          toolName: existing?.toolName ?? toolName,
          argsJson: existing?.argsJson,
          output: (existing?.output ?? "") + chunk,
          status: "running",
        }
      } else {
        const isError = Boolean(event.data?.isError)
        const finalOutput = event.data?.output || existing?.output || ""
        nextPart = {
          type: "tool_call",
          toolCallId,
          toolName: existing?.toolName ?? toolName,
          argsJson: existing?.argsJson,
          output: finalOutput || undefined,
          isError,
          status: isError ? "error" : "completed",
        }
      }
      const toolPart = {
        ...nextPart,
        planStep: existing?.planStep ?? event.data?.step,
      }
      const nextParts =
        existingIdx >= 0
          ? item.parts.map((part, idx) =>
              idx === existingIdx ? toolPart : part
            )
          : [...item.parts, toolPart]
      return {
        ...item,
        status: "streaming",
        parts: nextParts,
      }
    })

    return {
      ...base,
      messages,
      runStartedAtByMessage: previous.runStartedAtByMessage[messageId]
        ? previous.runStartedAtByMessage
        : { ...previous.runStartedAtByMessage, [messageId]: Date.now() },
      activeRun,
    }
  }

  if (event.type === "plan.step") {
    const { step, stepStatus } = event.data ?? {}
    if (!step || !stepStatus) return base
    return {
      ...base,
      messages: previous.messages.map((item) => {
        if (
          item.runId !== event.runId ||
          item.role !== "assistant" ||
          !item.planSteps?.[step - 1]
        ) {
          return item
        }
        return {
          ...item,
          planSteps: item.planSteps.map((entry, index) =>
            index + 1 === step ? { ...entry, status: stepStatus } : entry
          ),
        }
      }),
    }
  }

  if (event.type === "tool.approval_required") {
    const approvalId = event.data?.approvalId
    if (!approvalId) return base
    return {
      ...base,
      pendingApproval: formatApproval(event.runId, {
        id: approvalId,
        toolCallId: event.data?.toolCallId ?? approvalId,
        toolName: event.data?.toolName,
        argsJson: event.data?.argsJson,
      }),
      activeRun,
    }
  }

  if (event.type === "tool.approval_resolved") {
    return previous.pendingApproval?.id === event.data?.approvalId
      ? { ...base, pendingApproval: null }
      : base
  }

  // 终态事件：收敛助手消息状态、记录耗时并清理活动 Run。
  const finalStatus = event.type.replace("run.", "")
  const fallbackText = event.data?.text
  const isPlan =
    event.type === "run.completed" && event.data?.planReady === true
  const messageId = resolveAssistantMessageId(previous.messages, event)
  const startedAt = previous.runStartedAtByMessage[messageId]
  const resolvedDurationMs =
    typeof event.data?.durationMs === "number" && event.data.durationMs > 0
      ? event.data.durationMs
      : startedAt
        ? Math.max(0, Date.now() - startedAt)
        : undefined
  const messages = previous.messages.map((item) => {
    const matched =
      (event.messageId && item.id === event.messageId) ||
      (item.runId === event.runId && item.role === "assistant")
    if (!matched) return item
    const settledParts: ChatMessagePart[] = item.parts.map((part) =>
      part.type === "tool_call" &&
      (part.status === "running" || part.status === "preparing")
        ? { ...part, status: "interrupted" }
        : part
    )
    const hasText = settledParts.some(
      (part) => part.type === "text" && Boolean(part.text?.trim())
    )
    let nextParts = settledParts
    if (isPlan && fallbackText) {
      // 终态携带服务端保存的完整计划，确认和预览使用同一份正文。
      const processParts =
        settledParts.at(-1)?.type === "text"
          ? settledParts.slice(0, -1)
          : settledParts
      nextParts = [...processParts, { type: "text", text: fallbackText }]
    } else if (!hasText && fallbackText) {
      nextParts = [...settledParts, { type: "text", text: fallbackText }]
    }
    return {
      ...item,
      status: finalStatus,
      errorCode: event.data?.errorCode,
      usage: event.data?.usage,
      isPlan,
      ...(resolvedDurationMs !== undefined
        ? { durationMs: resolvedDurationMs }
        : {}),
      parts: nextParts,
    }
  })
  return {
    ...base,
    messages,
    durationMsByMessage:
      resolvedDurationMs !== undefined
        ? { ...previous.durationMsByMessage, [messageId]: resolvedDurationMs }
        : previous.durationMsByMessage,
    pendingApproval:
      previous.pendingApproval?.runId === event.runId
        ? null
        : previous.pendingApproval,
    activeRun:
      previous.activeRun?.id === event.runId ? null : previous.activeRun,
    pendingPlanRunId: isPlan ? event.runId : previous.pendingPlanRunId,
    sessionUsage: addSessionUsage(previous.sessionUsage, event.data?.usage),
  }
}

/** 将一次终态事件携带的 Run 用量累加到会话合计；快照之后才结束的 Run 只会经由事件计入一次。 */
function addSessionUsage(
  total: ChatSessionUsage | null,
  usage: ChatSessionUsage | undefined
): ChatSessionUsage | null {
  if (!usage) return total
  return {
    inputTokens: (total?.inputTokens ?? 0) + usage.inputTokens,
    outputTokens: (total?.outputTokens ?? 0) + usage.outputTokens,
    cacheReadTokens: (total?.cacheReadTokens ?? 0) + usage.cacheReadTokens,
    cacheWriteTokens: (total?.cacheWriteTokens ?? 0) + usage.cacheWriteTokens,
    modelCalls: (total?.modelCalls ?? 0) + usage.modelCalls,
  }
}

/** Synchronize session events and limit transient interactions to locally submitted runs. */
export function useLiveChat(sessionId: string | null) {
  const [view, setView] = useState<LiveState>(empty)
  const { refreshApps } = useAppNavigation()
  /** Refresh navigation after Agent changes without reconnecting the run stream on provider updates. */
  const onAppChange = useEffectEvent(refreshApps)
  // 交互卡只属于本地刚发起的请求，不从历史消息恢复。
  const [submittedRunId, setSubmittedRunId] = useState<string>()
  const [reload, setReload] = useState(0)
  const [modelReload, setModelReload] = useState(0)
  const [models, setModels] = useState<ChatModel[]>([])
  const [providers, setProviders] = useState<ChatProvider[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [modelsError, setModelsError] = useState("")
  const attempts = useRef(
    new Map<
      string,
      {
        signature: string
        id: string
      }
    >()
  )
  const sendControllers = useRef(new Set<AbortController>())
  const eventSeqRef = useRef("0")
  const [streamConnected, setStreamConnected] = useState(false)
  const activeRunId =
    view.sessionId === sessionId ? view.activeRun?.id : undefined
  const shouldPoll =
    view.sessionId === sessionId && (view.sending || activeRunId)
  eventSeqRef.current = view.eventSeq

  const apply = (id: string, data: SessionDetail) => {
    setView((previous) =>
      previous.sessionId === id ? mergeDetail(previous, data) : previous
    )
  }

  useEffect(() => {
    setSubmittedRunId(undefined)
    if (!sessionId) {
      setView(empty)
      return
    }
    const controller = new AbortController()
    setView({ ...empty, sessionId, loading: true })
    void chatApi.get(sessionId, "", controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) apply(sessionId, data)
      },
      (cause: Error) => {
        if (!controller.signal.aborted)
          setView((previous) =>
            previous.sessionId === sessionId
              ? { ...previous, loading: false, error: cause.message }
              : previous
          )
      }
    )
    return () => controller.abort()
  }, [sessionId, reload])

  useEffect(() => {
    const controller = new AbortController()
    setModelsLoading(true)
    setModelsError("")
    // 并行拉取供应商摘要用于展示图标与分组；非管理员或接口不可用时静默回退到模型名称推断。
    void chatApi.providers(controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) setProviders(items)
      },
      () => {
        if (!controller.signal.aborted) setProviders([])
      }
    )
    void chatApi.models(controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return
        setModels(items)
        setModelsLoading(false)
      },
      (cause: Error) => {
        if (controller.signal.aborted) return
        setModelsError(cause.message)
        setModelsLoading(false)
      }
    )
    return () => controller.abort()
  }, [modelReload])

  // 安装含真实消息 ID 和事件水位的快照后，再接续该 Run 的增量。
  useEffect(() => {
    if (!sessionId || !activeRunId) {
      setStreamConnected(false)
      return
    }
    const source = new EventSource(
      chatApi.eventsUrl(sessionId, eventSeqRef.current)
    )
    const onOpen = () => setStreamConnected(true)
    const onError = () => setStreamConnected(false)
    const onReset = () => {
      source.close()
      setStreamConnected(false)
      setReload((value) => value + 1)
    }
    const onEvent = (raw: MessageEvent<string>) => {
      const parsed = parseStreamEvent(raw.data)
      if (!parsed) return
      setStreamConnected(true)
      if (
        parsed.type === "tool.end" &&
        parsed.data?.toolName === APP_TOOL.MANAGE &&
        !parsed.data.isError
      ) {
        void onAppChange()
      }
      setView((previous) => applyStreamEvent(previous, parsed))
    }

    source.addEventListener("open", onOpen)
    source.addEventListener("error", onError)
    source.addEventListener("stream.reset", onReset)
    for (const type of STREAM_EVENT_TYPES) {
      source.addEventListener(type, onEvent as EventListener)
    }

    return () => {
      setStreamConnected(false)
      source.close()
    }
  }, [sessionId, activeRunId])

  // 兜底轮询：仅在 SSE 未连通时生效，一旦 SSE 接管则停止轮询。
  useEffect(() => {
    if (!sessionId || !shouldPoll || streamConnected) return
    const controller = new AbortController()
    let inFlight = false
    const poll = () => {
      if (inFlight) return
      inFlight = true
      void chatApi
        .get(sessionId, "", controller.signal)
        .then(
          (data) => {
            if (controller.signal.aborted) return
            setView((previous) => {
              if (previous.sessionId !== sessionId) return previous
              if (
                previous.sending &&
                data.snapshotSeq === previous.snapshotSeq &&
                !data.activeRun
              )
                return previous
              return mergeDetail(previous, data)
            })
          },
          () => {
            /* 提交请求会报告错误；轮询失败保留当前消息。 */
          }
        )
        .finally(() => {
          inFlight = false
        })
    }
    const timer = window.setInterval(poll, 1500)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [sessionId, shouldPoll, streamConnected])

  useEffect(
    () => () => {
      for (const controller of sendControllers.current) controller.abort()
    },
    []
  )

  /** 显示乐观消息并发送本次会话的文本和结构化引用。 */
  async function send(
    modelId: string,
    text: string,
    targetSessionId?: string,
    options: ChatRunOptions = {}
  ): Promise<boolean> {
    const targetId = targetSessionId ?? sessionId
    if (!targetId) return false
    if (
      !targetSessionId &&
      (view.sessionId !== targetId || view.sending || view.activeRun)
    )
      return false
    const previous = attempts.current.get(targetId)
    const signature = JSON.stringify([modelId, text, options])
    const id =
      previous?.signature === signature ? previous.id : crypto.randomUUID()
    attempts.current.set(targetId, { signature, id })
    const optimisticRun = `pending:${id}`
    const optimisticParts: ChatMessagePart[] = []
    if (text) optimisticParts.push({ type: "text", text })
    for (const att of options.attachments ?? []) {
      if (att.kind === "page" || att.kind === "app") {
        optimisticParts.push({
          type: "page_reference",
          name: att.name,
          href: att.href,
        })
      } else {
        optimisticParts.push({
          type: "file",
          name: att.name,
          path: att.path,
          mediaType: att.mediaType,
          size: att.size,
          text: att.content,
        })
      }
    }
    const optimistic: ChatMessage[] = [
      {
        id: `${id}:user`,
        runId: optimisticRun,
        messageSeq: "0",
        role: "user",
        status: "completed",
        parts: optimisticParts,
      },
      {
        id: `${id}:assistant`,
        runId: optimisticRun,
        messageSeq: "0",
        role: "assistant",
        status: "pending",
        parts: [],
      },
    ]
    setView((current) =>
      current.sessionId === targetId
        ? {
            ...current,
            messages: [...current.messages, ...optimistic],
            sending: true,
            error: "",
          }
        : targetSessionId
          ? {
              ...empty,
              sessionId: targetId,
              messages: optimistic,
              sending: true,
            }
          : current
    )
    const controller = new AbortController()
    sendControllers.current.add(controller)
    try {
      const data = await chatApi.send(
        targetId,
        {
          clientRequestId: id,
          modelConfigId: modelId,
          text,
          ...options,
        },
        controller.signal
      )
      apply(targetId, data)
      setSubmittedRunId(data.messages.items.at(-1)?.runId)
      if (attempts.current.get(targetId)?.id === id)
        attempts.current.delete(targetId)
      return true
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : "发送失败，请重试"
      let accepted = false
      try {
        const data = await chatApi.get(targetId, "", controller.signal)
        accepted = data.messages.items.some(
          (item) =>
            item.role === "user" &&
            textOf(item) === text &&
            BigInt(item.messageSeq) > BigInt(view.snapshotSeq)
        )
        apply(targetId, data)
      } catch {
        /* 保留发送错误，供用户重试。 */
      }
      setView((current) =>
        current.sessionId === targetId
          ? {
              ...current,
              messages: current.messages.filter(
                (item) => item.runId !== optimisticRun
              ),
              error: accepted ? "" : error,
            }
          : current
      )
      if (accepted && attempts.current.get(targetId)?.id === id)
        attempts.current.delete(targetId)
      return accepted
    } finally {
      sendControllers.current.delete(controller)
      setView((current) =>
        current.sessionId === targetId
          ? { ...current, sending: false }
          : current
      )
    }
  }

  async function cancel(): Promise<void> {
    if (!sessionId || !view.activeRun) return
    const controller = new AbortController()
    try {
      await chatApi.cancel(sessionId, view.activeRun.id, controller.signal)
    } catch (cause) {
      setView((current) =>
        current.sessionId === sessionId
          ? {
              ...current,
              error:
                cause instanceof Error ? cause.message : "停止失败，请重试",
            }
          : current
      )
    }
  }

  async function loadOlder(): Promise<void> {
    if (!sessionId || !view.nextCursor || view.loadingOlder) return
    const cursor = view.nextCursor
    const controller = new AbortController()
    setView((current) =>
      current.sessionId === sessionId
        ? { ...current, loadingOlder: true, error: "" }
        : current
    )
    try {
      const data = await chatApi.get(sessionId, cursor, controller.signal)
      setView((current) => {
        if (current.sessionId !== sessionId) return current
        const seen = new Set(current.messages.map((item) => item.id))
        const olderItems = data.messages.items.filter(
          (item) => !seen.has(item.id)
        )
        const durationMsByMessage = hydrateDurations(
          olderItems,
          current.durationMsByMessage
        )
        return {
          ...current,
          messages: [...olderItems, ...current.messages],
          durationMsByMessage,
          nextCursor: data.messages.nextCursor,
        }
      })
    } catch (cause) {
      setView((current) =>
        current.sessionId === sessionId
          ? {
              ...current,
              error:
                cause instanceof Error ? cause.message : "加载失败，请重试",
            }
          : current
      )
    } finally {
      setView((current) =>
        current.sessionId === sessionId
          ? { ...current, loadingOlder: false }
          : current
      )
    }
  }

  const [resolvingApproval, setResolvingApproval] = useState(false)

  const resolveApproval = async (approved: boolean) => {
    const current = view.pendingApproval
    if (!sessionId || !current || resolvingApproval) return
    setResolvingApproval(true)
    try {
      await chatApi.resolveApproval(
        sessionId,
        current.runId,
        current.id,
        approved
      )
      setView((prev) =>
        prev.pendingApproval?.id === current.id
          ? { ...prev, pendingApproval: null }
          : prev
      )
    } catch (cause) {
      setView((prev) => ({
        ...prev,
        error: cause instanceof Error ? cause.message : "提交审批失败，请重试",
      }))
    } finally {
      setResolvingApproval(false)
    }
  }

  return {
    ...view,
    submittedRunId,
    /** 取消或入队后收起本次交互。 */
    dismissAction: () => setSubmittedRunId(undefined),
    resolvingApproval,
    resolveApproval,
    models,
    providers,
    modelsLoading,
    modelsError,
    retry: () => setReload((value) => value + 1),
    retryModels: () => setModelReload((value) => value + 1),
    send,
    cancel,
    loadOlder,
  }
}
