import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { toast } from "sonner"
import { useAuth } from "@/features/auth/hooks/auth-context"
import {
  agentReducer,
  createSession,
  initialWorkspace,
  isAgentMessageRunning,
  localSessionLimitReached,
  type AgentReference,
} from "../model/agent-state"
import {
  initialPreview,
  previewReducer,
  type AgentPreviewTab,
} from "../model/preview-state"
import type { AgentRepositoryChanges } from "../model/resources"
import {
  WORKSPACE_OPTIONS,
  type WorkspaceOption,
} from "../model/composer-options"
import { chatApi, type SessionSummary } from "../api/chat-api"
import { useLiveChat } from "./use-live-chat"
import { FolderIcon } from "lucide-react"

const pendingKey = "workbench.agent.create-request"
const pinnedKey = "workbench.agent.pinned-sessions"

function loadPinnedIds(): string[] {
  try {
    const raw = localStorage.getItem(pinnedKey)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === "string")
  } catch {
    return []
  }
}

function savePinnedIds(ids: string[]) {
  try {
    localStorage.setItem(pinnedKey, JSON.stringify(ids))
  } catch {
    // 本地存储不可用时仅保留内存状态。
  }
}

const useWorkspaceState = () => {
  const [state, dispatch] = useReducer(
    agentReducer,
    undefined,
    initialWorkspace
  )
  const [pinnedIds, setPinnedIds] = useState<string[]>(loadPinnedIds)
  const togglePinSession = (id: string) => {
    setPinnedIds((current) => {
      const next = current.includes(id)
        ? current.filter((item) => item !== id)
        : [id, ...current]
      savePinnedIds(next)
      return next
    })
  }
  const unpinSession = (id: string) => {
    setPinnedIds((current) => {
      if (!current.includes(id)) return current
      const next = current.filter((item) => item !== id)
      savePinnedIds(next)
      return next
    })
  }
  const [panelOpen, setPanelOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [workspaces, setWorkspaces] =
    useState<WorkspaceOption[]>(WORKSPACE_OPTIONS)
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState("default")
  const createWorkspace = (name: string, path?: string) => {
    const trimmed = name.trim().slice(0, 60)
    if (!trimmed) return null
    const id = `ws-${crypto.randomUUID().slice(0, 8)}`
    const next: WorkspaceOption = {
      id,
      name: trimmed,
      path: path?.trim().slice(0, 200) || `~/${trimmed}`,
      icon: FolderIcon,
    }
    setWorkspaces((current) => [...current, next])
    setSelectedWorkspaceId(id)
    return next
  }
  const requestId = useRef("")
  const pending = useRef<{
    controller: AbortController
    result: Promise<string | null>
  } | null>(null)
  useEffect(() => () => pending.current?.controller.abort(), [])
  const [preview, updatePreview] = useReducer(previewReducer, initialPreview)
  const activePreview = preview.tabs.find((tab) => tab.id === preview.activeId)
  const previewReference =
    activePreview?.kind === "file" ? activePreview.reference : null
  const setDocumentOpen = (open: boolean) =>
    updatePreview({ type: "visibility", open })
  const clearPreview = () => updatePreview({ type: "reset" })
  const openTab = (tab: AgentPreviewTab) => updatePreview({ type: "open", tab })
  const openPreview = (reference: AgentReference | null) => {
    if (reference?.kind === "page") return
    openTab(
      reference
        ? { id: `file:${reference.name}`, kind: "file", reference }
        : { id: "document", kind: "document" }
    )
  }
  const openChanges = (repository: AgentRepositoryChanges, path?: string) =>
    openTab({
      id: `changes:${repository.path}`,
      kind: "changes",
      repository,
      path,
    })
  const active =
    state.sessions.find((session) => session.id === state.activeId) ?? null
  const live = useLiveChat(active?.saved ? active.id : null)
  useEffect(() => {
    if (
      active?.saved &&
      live.sessionId === active.id &&
      live.title &&
      live.title !== active.title
    )
      dispatch({ type: "rename", id: active.id, value: live.title })
  }, [active?.id, active?.saved, active?.title, live.sessionId, live.title])
  const activeRun = active?.messages.find(isAgentMessageRunning) ?? null

  function openSession(
    record: SessionSummary,
    source: "created" | "opened" = "opened",
    workspaceId?: string
  ) {
    dispatch({
      type: "create",
      session: {
        ...createSession(record.id),
        title: record.title,
        saved: source,
        ...(workspaceId ? { workspaceId } : {}),
      },
    })
    clearPreview()
  }

  function newSession(workspaceId?: string): Promise<string | null> {
    if (pending.current) return pending.current.result
    const targetWorkspaceId =
      workspaceId ?? selectedWorkspaceId ?? active?.workspaceId ?? "default"
    if (!requestId.current) {
      try {
        requestId.current =
          sessionStorage.getItem(pendingKey) || crypto.randomUUID()
        sessionStorage.setItem(pendingKey, requestId.current)
      } catch {
        requestId.current ||= crypto.randomUUID()
      }
    }
    const controller = new AbortController()
    setCreating(true)
    const result = chatApi
      .create(requestId.current, controller.signal)
      .then((record) => {
        if (controller.signal.aborted) return null
        openSession(record, "created", targetWorkspaceId)
        requestId.current = ""
        try {
          sessionStorage.removeItem(pendingKey)
        } catch {
          // 浏览器存储不可用时，本页仍可通过内存中的请求键重试。
        }
        return record.id
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) toast.error(error.message)
        return null
      })
      .finally(() => {
        pending.current = null
        if (!controller.signal.aborted) setCreating(false)
      })
    pending.current = { controller, result }
    return result
  }

  const branchFromMessage = (messageId: string) => {
    if (
      !active?.messages.some(
        (message) => message.id === messageId && message.role === "assistant"
      )
    )
      return null
    if (localSessionLimitReached(state)) {
      toast.error("最多保留 20 个会话，请先删除不需要的会话")
      return null
    }
    const id = crypto.randomUUID()
    dispatch({
      type: "branch",
      id: active.id,
      messageId,
      newId: id,
    })
    clearPreview()
    setPanelOpen(false)
    return id
  }

  /** 只附加显式引用的当前视图链接，不自动读取业务页面正文。 */
  const openPanel = async (reference: AgentReference) => {
    const id = active?.id ?? (await newSession())
    if (!id) return
    if (!active || active.saved) {
      toast.info("当前聊天只支持文本消息")
    } else if ((active?.references.length ?? 0) >= 8)
      toast.error("最多添加 8 个引用，请先移除不需要的引用")
    else dispatch({ type: "attach", id, reference })
    setPanelOpen(true)
  }

  return {
    state,
    active,
    live,
    activeRun,
    dispatch,
    newSession,
    openSession,
    creating,
    branchFromMessage,
    panelOpen,
    setPanelOpen,
    documentOpen: preview.open,
    setDocumentOpen,
    previewReference,
    previewTabs: preview.tabs,
    activePreview,
    openPreview,
    openChanges,
    clearPreview,
    workspaces,
    selectedWorkspaceId,
    selectWorkspace: setSelectedWorkspaceId,
    createWorkspace,
    selectPreview: (id: string) => updatePreview({ type: "select", id }),
    closePreview: (id: string) => updatePreview({ type: "close", id }),
    openPanel,
    pinnedIds,
    togglePinSession,
    unpinSession,
  }
}

const AgentContext = createContext<ReturnType<typeof useWorkspaceState> | null>(
  null
)

function AgentStateProvider({ children }: { children: ReactNode }) {
  const workspace = useWorkspaceState()
  return (
    <AgentContext.Provider value={workspace}>{children}</AgentContext.Provider>
  )
}

/** 登录用户变化时卸载旧状态，避免不同账号共享会话或异步文件结果。 */
export function AgentWorkspaceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  return (
    <AgentStateProvider key={user?.id ?? ""}>{children}</AgentStateProvider>
  )
}

/** 获取当前账号共享的会话与展示状态，调用方不能创建平行状态源。 */
export const useAgentWorkspace = () => {
  const workspace = useContext(AgentContext)
  if (!workspace) throw new Error("AgentWorkspaceProvider is required")
  return workspace
}
