import { useEffect, useRef, useState } from "react"
import {
  chatApi,
  parseStreamEvent,
  type ChatMessage,
  type ChatModel,
  type ChatProvider,
  type ChatStreamEvent,
  type SessionDetail,
} from "../api/chat-api"

type LiveState = {
  sessionId: string
  title: string
  messages: ChatMessage[]
  activeRun: SessionDetail["activeRun"]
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
  title: "",
  messages: [],
  activeRun: null,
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

function mergeDetail(previous: LiveState, data: SessionDetail): LiveState {
  if (BigInt(data.snapshotSeq) < BigInt(previous.snapshotSeq)) return previous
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
  const terminal = (status: string) =>
    ["completed", "failed", "cancelled", "interrupted"].includes(status)
  for (const item of latest) {
    const prior = byId.get(item.id)
    if (prior && terminal(prior.status) && !terminal(item.status)) continue
    byId.set(item.id, item)
  }
  const activeRun =
    data.activeRun &&
    [...byId.values()].some(
      (item) =>
        item.runId === data.activeRun?.id &&
        item.role === "assistant" &&
        terminal(item.status)
    )
      ? null
      : data.activeRun
  const nextEventSeq =
    data.eventSeq && BigInt(data.eventSeq) > BigInt(previous.eventSeq)
      ? data.eventSeq
      : previous.eventSeq
  return {
    ...previous,
    title: data.session.title,
    messages: [...byId.values()].sort((a, b) =>
      BigInt(a.messageSeq) < BigInt(b.messageSeq) ? -1 : 1
    ),
    activeRun,
    snapshotSeq: data.snapshotSeq,
    eventSeq: nextEventSeq,
    nextCursor: olderLoaded ? previous.nextCursor : data.messages.nextCursor,
    loading: false,
    error: "",
  }
}

const STREAM_EVENT_TYPES = [
  "run.started",
  "message.delta",
  "run.completed",
  "run.failed",
  "run.cancelled",
  "run.interrupted",
] as const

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

  if (event.type === "run.started") {
    return {
      ...base,
      activeRun: { id: event.runId, status: "running" },
    }
  }

  if (event.type === "message.delta") {
    const delta = event.data?.text ?? ""
    if (!delta) return base
    const messages = previous.messages.map((item) => {
      const matched =
        (event.messageId && item.id === event.messageId) ||
        (item.runId === event.runId && item.role === "assistant")
      if (!matched) return item
      const currentText = textOf(item)
      return {
        ...item,
        status: "streaming",
        parts: [{ type: "text", text: currentText + delta }],
      }
    })
    return {
      ...base,
      messages,
      activeRun: { id: event.runId, status: "running" },
    }
  }

  // 终态事件：收敛助手消息状态并清理活动 Run。
  const finalStatus = event.type.replace("run.", "")
  const fallbackText = event.data?.text
  const messages = previous.messages.map((item) => {
    const matched =
      (event.messageId && item.id === event.messageId) ||
      (item.runId === event.runId && item.role === "assistant")
    if (!matched) return item
    const existingText = textOf(item)
    const nextText = existingText || fallbackText || ""
    return {
      ...item,
      status: finalStatus,
      parts: nextText ? [{ type: "text", text: nextText }] : item.parts,
    }
  })
  return {
    ...base,
    messages,
    activeRun:
      previous.activeRun?.id === event.runId ? null : previous.activeRun,
  }
}

export function useLiveChat(sessionId: string | null) {
  const [view, setView] = useState<LiveState>(empty)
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
        modelId: string
        text: string
        id: string
      }
    >()
  )
  const sendControllers = useRef(new Set<AbortController>())
  const eventSeqRef = useRef("0")
  const [streamConnected, setStreamConnected] = useState(false)
  const activeRunId = view.activeRun?.id
  const shouldStream =
    Boolean(sessionId) &&
    view.sessionId === sessionId &&
    (view.sending || Boolean(activeRunId))
  eventSeqRef.current = view.eventSeq

  const apply = (id: string, data: SessionDetail) => {
    setView((previous) =>
      previous.sessionId === id ? mergeDetail(previous, data) : previous
    )
  }

  useEffect(() => {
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

  // 存在活动 Run 或发送中时建立单条 SSE 订阅；合并为 shouldStream 避免 sending->activeRun 切换时重复建连。
  useEffect(() => {
    if (!sessionId || !shouldStream) {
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
  }, [sessionId, shouldStream])

  // 兜底轮询：仅在 SSE 未连通时生效，一旦 SSE 接管则停止轮询。
  useEffect(() => {
    if (!sessionId || !shouldStream || streamConnected) return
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
  }, [sessionId, shouldStream, streamConnected])

  useEffect(
    () => () => {
      for (const controller of sendControllers.current) controller.abort()
    },
    []
  )

  async function send(
    modelId: string,
    text: string,
    targetSessionId?: string
  ): Promise<boolean> {
    const targetId = targetSessionId ?? sessionId
    if (!targetId) return false
    if (
      !targetSessionId &&
      (view.sessionId !== targetId || view.sending || view.activeRun)
    )
      return false
    const previous = attempts.current.get(targetId)
    const id =
      previous?.modelId === modelId && previous.text === text
        ? previous.id
        : crypto.randomUUID()
    attempts.current.set(targetId, { modelId, text, id })
    const optimisticRun = `pending:${id}`
    const optimistic: ChatMessage[] = [
      {
        id: `${id}:user`,
        runId: optimisticRun,
        messageSeq: "0",
        role: "user",
        status: "completed",
        parts: [{ type: "text", text }],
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
        { clientRequestId: id, modelConfigId: modelId, text },
        controller.signal
      )
      apply(targetId, data)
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
        return {
          ...current,
          messages: [
            ...data.messages.items.filter((item) => !seen.has(item.id)),
            ...current.messages,
          ],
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

  return {
    ...view,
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
