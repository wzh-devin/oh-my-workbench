import { useMarket } from "@/features/subapps/model/market"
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
  composerPreferencesKey,
  composerPreferencesSchema,
  createSession,
  DRAFT_SESSION_ID,
  initialWorkspace,
  isAgentMessageRunning,
  localSessionLimitReached,
  type AgentReference,
  type ComposerPreferences,
} from "../model/agent-state"
import {
  initialPreview,
  previewReducer,
  type AgentPreviewTab,
} from "../model/preview-state"
import type { AgentRepositoryChanges } from "../model/resources"
import {
  snapReasoningEffort,
  type WorkspaceOption,
} from "../model/composer-options"
import {
  chatApi,
  type SessionSummary,
  type WorkbenchApp,
} from "../api/chat-api"
import {
  workspaceApi,
  type WorkspaceService,
  type WorkspaceSummary,
} from "../api/workspace-api"
import { useLiveChat } from "./use-live-chat"
import { FolderIcon } from "lucide-react"

const pendingKey = "workbench.agent.create-request"
const pinnedKey = "workbench.agent.pinned-sessions"

/** 只恢复通过校验的输入偏好，损坏的记录沿用新会话的默认权限。 */
function loadComposerPreferences(key: string): ComposerPreferences {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    return composerPreferencesSchema.parse(JSON.parse(raw))
  } catch {
    return {}
  }
}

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

/** Adapts the persisted workspace for the sidebar and composer. */
const toWorkspaceOption = (item: WorkspaceSummary): WorkspaceOption => ({
  id: item.id,
  name: item.name,
  path: item.rootKey,
  version: item.version,
  isDefault: item.isDefault,
  icon: FolderIcon,
})

/** 管理当前会话、输入偏好、工作区选择和预览状态。 */
const useWorkspaceState = () => {
  const { user } = useAuth()
  const [state, dispatch] = useReducer(agentReducer, user?.id, (userId) =>
    initialWorkspace(
      userId
        ? loadComposerPreferences(
            composerPreferencesKey(userId, DRAFT_SESSION_ID)
          )
        : undefined
    )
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
  const [creatingWorkspace, setCreatingWorkspace] = useState(false)
  const { signature } = useMarket()
  const [catalog, setApps] = useState<{
    signature: string
    apps: WorkbenchApp[]
  }>()
  const [appsError, setAppsError] = useState(false)
  const [appsLoading, setAppsLoading] = useState(true)
  const [extensions, setExtensions] = useState<WorkbenchApp[]>([])
  const [appsRevision, reloadApps] = useReducer((v: number) => v + 1, 0)
  // 服务端按生效部署返回工具，包括没有菜单入口的纯 API 应用。
  const apps = catalog?.signature === signature ? catalog.apps : []
  const mentionApps = [...apps, ...extensions]
  useEffect(() => {
    if (!user) return
    const controller = new AbortController()
    // 外部扩展是可选目录：加载失败不影响内置应用的引用。
    void chatApi
      .extensions(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setExtensions(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setExtensions([])
      })
    return () => controller.abort()
  }, [user, appsRevision])
  useEffect(() => {
    if (!user) return
    const controller = new AbortController()
    void chatApi
      .apps(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setApps({ signature, apps: result })
          setAppsError(false)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setAppsError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setAppsLoading(false)
      })
    return () => controller.abort()
  }, [user, appsRevision, signature])
  /** 重新拉取目录，保留会话草稿和文件功能。 */
  const retryApps = () => {
    setAppsError(false)
    setAppsLoading(true)
    reloadApps()
  }
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([])
  const [workspaceChoice, selectWorkspace] = useState("")
  const [workspacesLoading, setWorkspacesLoading] = useState(true)
  const [workspacesError, setWorkspacesError] = useState("")
  const [workspacesRevision, setWorkspacesRevision] = useState(0)
  const selectedWorkspaceId =
    workspaces.find((item) => item.id === workspaceChoice)?.id ??
    workspaces.find((item) => item.isDefault)?.id ??
    workspaces[0]?.id ??
    ""

  /** Loads the authoritative workspace list after a retry or default change. */
  const retryWorkspaces = () => {
    setWorkspacesLoading(true)
    setWorkspacesError("")
    setWorkspacesRevision((current) => current + 1)
  }

  useEffect(() => {
    if (!user) return
    const controller = new AbortController()
    workspaceApi
      .list(controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return
        setWorkspaces(items.map(toWorkspaceOption))
        setWorkspacesLoading(false)
      })
      .catch((cause: Error) => {
        if (controller.signal.aborted) return
        setWorkspacesError(cause.message)
        setWorkspacesLoading(false)
      })
    return () => controller.abort()
  }, [user, workspacesRevision])

  const createWorkspace = async (
    name: string
  ): Promise<WorkspaceOption | null> => {
    const trimmed = name.trim().slice(0, 60)
    if (!trimmed || creatingWorkspace) return null
    setCreatingWorkspace(true)
    try {
      const record = await workspaceApi.create(trimmed)
      const next = toWorkspaceOption(record)
      setWorkspaces((current) => [
        ...current.filter((item) => item.id !== next.id),
        next,
      ])
      selectWorkspace(next.id)
      return next
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "创建工作区失败，请重试"
      )
      return null
    } finally {
      setCreatingWorkspace(false)
    }
  }

  /** 将活跃工作区移入归档桶（保留工作区文件，仅在归档桶永久删除时才清理文件）。 */
  const archiveWorkspace = async (
    id: string
  ): Promise<WorkspaceOption | null> => {
    const target = workspaces.find((item) => item.id === id)
    if (!target) return null
    try {
      const record = await workspaceApi.archive(target.id, target.version)
      setWorkspaces((current) => current.filter((item) => item.id !== id))
      if (workspaceChoice === id) selectWorkspace("")
      return toWorkspaceOption(record)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "归档工作区失败，请重试"
      )
      return null
    }
  }

  /** Persists the default designation and refreshes the affected workspace versions. */
  const setDefaultWorkspace = async (target: WorkspaceOption) => {
    try {
      await workspaceApi.setDefault(target.id, target.version)
      selectWorkspace(target.id)
      retryWorkspaces()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "设置默认工作区失败")
    }
  }

  /** 将已归档工作区恢复回活跃工作区列表。 */
  const restoreWorkspace = async (
    id: string,
    version: number
  ): Promise<WorkspaceOption | null> => {
    try {
      const record = await workspaceApi.restore(id, version)
      const next = toWorkspaceOption(record)
      setWorkspaces((current) => [
        ...current.filter((item) => item.id !== next.id),
        next,
      ])
      return next
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "恢复工作区失败，请重试"
      )
      return null
    }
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
        ? {
            id: reference.id.startsWith("plan:")
              ? reference.id
              : `file:${reference.name}`,
            kind: "file",
            reference,
          }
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
  /** Opens or focuses a workspace service in the right preview drawer. */
  const openService = (workspaceId: string, service: WorkspaceService) =>
    openTab({
      id: `service:${service.jobId}`,
      kind: "service",
      workspaceId,
      service,
    })
  const active =
    state.sessions.find((session) => session.id === state.activeId) ?? null
  const live = useLiveChat(active?.saved ? active.id : null)
  const resolvedWorkspaceId = active?.saved
    ? live.sessionId === active.id && !live.loading && !live.error
      ? live.workspaceId
      : active.workspaceId
    : selectedWorkspaceId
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

  const selectedModel =
    live.models.find((model) => model.id === active?.model) ?? live.models[0]
  const composerPreferences: ComposerPreferences = {
    model: selectedModel?.id ?? active?.model ?? "",
    // 模型目录尚未就绪时保留原档位，就绪后只发送模型支持的档位。
    reasoningEffort: selectedModel
      ? snapReasoningEffort(selectedModel.reasoning, active?.reasoningEffort)
      : active?.reasoningEffort,
    approvalMode: active?.approvalMode ?? "ask",
  }

  /** 记住最近使用的三项偏好，创建或编辑会话时同时保存该会话的独立副本。 */
  function rememberComposerPreferences(
    value = composerPreferences,
    id?: string
  ) {
    // 浏览器后退会复用空白页，已有内容的草稿保留自己的发送设置。
    const draft = state.sessions.find((item) => item.id === DRAFT_SESSION_ID)
    if (draft && draft.id !== id && !draft.draft && !draft.references.length) {
      dispatch({ type: "preferences", id: draft.id, value })
    }
    if (!user) return
    try {
      const raw = JSON.stringify(value)
      if (id && id !== DRAFT_SESSION_ID) {
        localStorage.setItem(composerPreferencesKey(user.id, id), raw)
      }
      localStorage.setItem(
        composerPreferencesKey(user.id, DRAFT_SESSION_ID),
        raw
      )
    } catch {
      toast.warning("无法保存会话偏好，刷新后可能丢失本次选择")
    }
  }

  /** 合并当前会话的最新记录，避免切换模型时覆盖另一标签页刚撤回的权限。 */
  function updateComposerPreferences(id: string, changes: ComposerPreferences) {
    const saved =
      user && id !== DRAFT_SESSION_ID
        ? loadComposerPreferences(composerPreferencesKey(user.id, id))
        : undefined
    const value = { ...composerPreferences, ...saved, ...changes }
    dispatch({ type: "preferences", id, value })
    rememberComposerPreferences(value, id)
  }

  /** 新建时复制当前输入设置，打开历史会话时只读取它自己的记录。 */
  function openSession(
    record: SessionSummary,
    source: "created" | "opened" = "opened"
  ) {
    let preferences: ComposerPreferences | undefined
    if (source === "created") {
      preferences = composerPreferences
      rememberComposerPreferences(preferences, record.id)
    } else if (user) {
      preferences = loadComposerPreferences(
        composerPreferencesKey(user.id, record.id)
      )
    }
    dispatch({
      type: "create",
      session: {
        ...createSession(record.id, preferences),
        title: record.title,
        saved: source,
        workspaceId: record.workspaceId,
      },
    })
    clearPreview()
  }

  /** Creates a chat in the selected workspace and keeps its retry key across a lost response. */
  function newSession(): Promise<string | null> {
    if (pending.current) return pending.current.result
    if (!selectedWorkspaceId) {
      toast.info(workspacesLoading ? "正在加载工作区" : "请先创建工作区")
      return Promise.resolve(null)
    }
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
      .create(requestId.current, controller.signal, selectedWorkspaceId)
      .then((record) => {
        if (controller.signal.aborted) return null
        openSession(record, "created")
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
    selectedModel,
    composerPreferences,
    rememberComposerPreferences,
    updateComposerPreferences,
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
    openService,
    clearPreview,
    apps,
    mentionApps,
    appsLoading,
    appsError,
    retryApps,
    workspaces,
    workspacesLoading,
    workspacesError,
    retryWorkspaces,
    selectedWorkspaceId,
    resolvedWorkspaceId,
    selectWorkspace,
    setDefaultWorkspace,
    createWorkspace,
    archiveWorkspace,
    restoreWorkspace,
    creatingWorkspace,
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
