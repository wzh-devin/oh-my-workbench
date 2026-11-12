import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useState,
  type ReactNode,
} from "react"
import { toast } from "sonner"
import { useAuth } from "@/features/auth/auth-context"
import {
  agentReducer,
  createSession,
  initialWorkspace,
  isAgentMessageRunning,
  type AgentReference,
} from "./agent-state"
import { DEMO_STEP_MS, getDemoTime } from "./agent-demo"
import {
  initialPreview,
  previewReducer,
  type AgentPreviewTab,
} from "./agent-preview-state"
import type { AgentRepositoryChanges } from "./agent-resources-data"

/** 页面和侧栏共享当次展示状态，刷新后恢复预置会话。 */
const useWorkspaceState = () => {
  const [state, dispatch] = useReducer(
    agentReducer,
    undefined,
    initialWorkspace
  )
  const [panelOpen, setPanelOpen] = useState(false)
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
  const running = state.sessions.some((session) =>
    session.messages.some(isAgentMessageRunning)
  )
  const activeRun = active?.messages.find(isAgentMessageRunning) ?? null

  useEffect(() => {
    if (!running) return
    // shortcut: 页面演示用本地计时推进；未来真实 Runtime 由用户另行接入。
    const timer = window.setInterval(
      () => dispatch({ type: "advance", now: getDemoTime() }),
      DEMO_STEP_MS
    )
    return () => window.clearInterval(timer)
  }, [running])

  /** 达到上限时保留现有会话，不通过自动清理删除用户内容。 */
  const newSession = () => {
    const blank = state.sessions.find(
      (session) =>
        !session.messages.length &&
        !session.draft &&
        !session.references.length &&
        !session.document
    )
    if (blank) {
      dispatch({ type: "select", id: blank.id })
      clearPreview()
      return blank.id
    }
    if (state.sessions.length >= 20) {
      toast.error("最多保留 20 个会话，请先删除不需要的会话")
      return null
    }
    const session = createSession(crypto.randomUUID())
    dispatch({ type: "create", session })
    clearPreview()
    return session.id
  }

  const branchFromMessage = (messageId: string) => {
    if (
      !active?.messages.some(
        (message) => message.id === messageId && message.role === "assistant"
      )
    )
      return null
    if (state.sessions.length >= 20) {
      toast.error("最多保留 20 个会话，请先删除不需要的会话")
      return null
    }
    const id = crypto.randomUUID()
    dispatch({
      type: "branch",
      id: active.id,
      messageId,
      newId: id,
      now: getDemoTime(),
    })
    clearPreview()
    setPanelOpen(false)
    return id
  }

  /** 只附加显式引用的当前视图链接，不自动读取业务页面正文。 */
  const openPanel = (reference: AgentReference) => {
    const id = active?.id ?? newSession()
    if (!id) return
    if ((active?.references.length ?? 0) >= 8)
      toast.error("最多添加 8 个引用，请先移除不需要的引用")
    else dispatch({ type: "attach", id, reference })
    setPanelOpen(true)
  }

  return {
    state,
    active,
    activeRun,
    dispatch,
    newSession,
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
    selectPreview: (id: string) => updatePreview({ type: "select", id }),
    closePreview: (id: string) => updatePreview({ type: "close", id }),
    openPanel,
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
