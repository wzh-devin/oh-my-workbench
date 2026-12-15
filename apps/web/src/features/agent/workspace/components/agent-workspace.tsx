import { useEffect, useRef, useState } from "react"
import { useNavigate, useParams } from "react-router"
import {
  ArchiveIcon,
  MoreHorizontalIcon,
  PlusIcon,
  ListFilterIcon,
  PanelRightIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { SidePanel } from "@/components/shared/side-panel"
import { InnerPanel } from "@/components/app-shell/inner-panel"
import { HeaderActions } from "@/components/app-shell/header-actions"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TraceWorkbench } from "@/features/trace"
import { useIsMobile } from "@/hooks/use-mobile"
import { useSidebar } from "@/components/ui/sidebar"
import { AgentConversation } from "./chat/agent-conversation"
import { AgentSidebar, type SidebarSessionItem } from "./agent-sidebar"
import { DocumentWorkspace } from "./preview/document-workspace"
import { AgentResources } from "./preview/agent-resources"
import { AgentChangesPreview } from "./preview/agent-changes-preview"
import { AgentServiceDetails } from "./preview/agent-service-details"
import { DetailPanel } from "@/components/app-shell/detail-panel"
import { AgentPreviewDrawer } from "./preview/agent-preview-drawer"
import type { AgentRepositoryChanges } from "../model/resources"
import { useAgentWorkspace } from "../hooks/agent-provider"
import { useWorkspaceFiles } from "../hooks/use-workspace-files"
import { useWorkspaceServices } from "../hooks/use-workspace-services"
import { DRAFT_SESSION_ID, type AgentReference } from "../model/agent-state"
import { chatApi } from "../api/chat-api"
import { workspaceApi, type WorkspaceService } from "../api/workspace-api"
import { useSessionHistory } from "../hooks/use-session-history"

const resourcesWidth = () => 320

/** 会话、对话与文档分区复用现有导航，保持其他业务模块的布局不变。 */
export function AgentWorkspace() {
  const {
    state,
    active,
    live,
    resolvedWorkspaceId,
    workspaces,
    dispatch,
    newSession,
    openSession,
    creating,
    documentOpen,
    setDocumentOpen,
    openPreview,
    openChanges: openRepository,
    openService: openServiceTab,
    previewTabs,
    activePreview,
    selectPreview,
    closePreview,
    clearPreview,
    pinnedIds,
    togglePinSession,
    unpinSession,
  } = useAgentWorkspace()
  const { sessionId: routeSessionId } = useParams<{ sessionId?: string }>()
  const navigate = useNavigate()
  const history = useSessionHistory()
  const { search, setSearch } = history
  const prevRouteSessionId = useRef<string | undefined>(routeSessionId)
  const routeSyncRef = useRef({
    active,
    historySessions: history.sessions,
    stateSessions: state.sessions,
    openSession,
    dispatch,
    clearPreview,
  })
  useEffect(() => {
    routeSyncRef.current = {
      active,
      historySessions: history.sessions,
      stateSessions: state.sessions,
      openSession,
      dispatch,
      clearPreview,
    }
  })

  // 地址栏与当前激活会话双向同步：支持直达 /agent/chat/:sessionId、刷新恢复以及浏览器前进/后退。
  useEffect(() => {
    const prev = prevRouteSessionId.current
    prevRouteSessionId.current = routeSessionId
    const sync = routeSyncRef.current
    if (routeSessionId) {
      if (sync.active?.id !== routeSessionId || !sync.active?.saved) {
        const known =
          sync.historySessions.find((item) => item.id === routeSessionId) ??
          sync.stateSessions.find((item) => item.id === routeSessionId)
        sync.openSession(
          {
            id: routeSessionId,
            title: known?.title ?? "加载中…",
            ...(known?.workspaceId ? { workspaceId: known.workspaceId } : {}),
          },
          "opened"
        )
      }
      return
    }
    if (prev && sync.active?.saved) {
      sync.dispatch({ type: "select", id: DRAFT_SESSION_ID })
      sync.clearPreview()
    }
  }, [routeSessionId])
  const [filesOpenSession, setFilesOpenSession] = useState<string | null>(null)
  const filesOpen = Boolean(active && filesOpenSession === active.id)
  const setFilesOpen = (open: boolean) =>
    setFilesOpenSession(open ? (active?.id ?? null) : null)
  const workspaceTree = useWorkspaceFiles(
    resolvedWorkspaceId,
    filesOpen && documentOpen
  )
  const retryWorkspaceFiles = workspaceTree.retry
  const prevActiveRunId = useRef<string | undefined>(live.activeRun?.id)
  useEffect(() => {
    const currentRunId = live.activeRun?.id
    if (prevActiveRunId.current && !currentRunId && filesOpen && documentOpen) {
      retryWorkspaceFiles()
    }
    prevActiveRunId.current = currentRunId
  }, [live.activeRun?.id, filesOpen, documentOpen, retryWorkspaceFiles])
  const [resourcesSession, setResourcesSession] = useState<string | null>(null)
  const resourcesOpen = Boolean(active && resourcesSession === active.id)
  const setResourcesOpen = (open: boolean) =>
    setResourcesSession(open ? (active?.id ?? null) : null)
  const [sessionTabState, setSessionTabState] = useState<{
    sessionId: string
    tab: "chat" | "trace" | "graph"
  } | null>(null)
  const sessionTab: "chat" | "trace" | "graph" =
    active?.saved && sessionTabState?.sessionId === active.id
      ? sessionTabState.tab
      : "chat"
  const setSessionTab = (tab: "chat" | "trace" | "graph") => {
    if (active?.saved) {
      setSessionTabState({ sessionId: active.id, tab })
    }
  }
  const changes =
    activePreview?.kind === "changes" ? activePreview.repository : null
  const activeServiceTab =
    activePreview?.kind === "service" ? activePreview : null
  const drawerTrigger = useRef<HTMLButtonElement>(null)
  const workspaceTrigger = useRef<HTMLButtonElement>(null)
  const previewTrigger = useRef<HTMLElement | null>(null)
  const resourceRead = useRef<AbortController | null>(null)
  useEffect(() => () => resourceRead.current?.abort(), [active?.id])
  const { setOpenMobile } = useSidebar()
  const isMobile = useIsMobile()
  const listed = new Set(history.sessions.map((session) => session.id))
  const pinnedSet = new Set(pinnedIds)
  const searchKeyword = search.trim().toLocaleLowerCase()
  const sessions = [
    ...state.sessions.filter(
      (session) => session.saved === "created" && !listed.has(session.id)
    ),
    ...history.sessions.map((record) => ({
      ...state.sessions.find((session) => session.id === record.id),
      ...record,
    })),
    ...state.sessions.filter(
      (session) => !session.saved && session.id !== DRAFT_SESSION_ID
    ),
  ]
    .map((session) => ({
      ...session,
      pinned: pinnedSet.has(session.id),
    }))
    .filter((session) =>
      session.title.toLocaleLowerCase().includes(searchKeyword)
    )

  /** 将会话移入归档桶（可在 Agent 设置 → 归档桶中恢复或永久删除）；同时提供一键撤销。 */
  const handleArchiveSession = async (session: SidebarSessionItem) => {
    const controller = new AbortController()
    try {
      const updated = await chatApi.archive(session.id, controller.signal)
      history.removeLocal(session.id)
      unpinSession(session.id)
      dispatch({ type: "delete", id: session.id })
      if (session.id === active?.id) {
        clearPreview()
        setResourcesOpen(false)
        navigate("/agent", { replace: true })
      }
      toast.success(`已归档“${session.title}”`, {
        action: {
          label: "撤销",
          onClick: () => {
            void chatApi
              .restore(updated.id, new AbortController().signal)
              .then((restored) => {
                history.prependLocal(restored)
                toast.success(`已恢复“${restored.title}”`)
              })
              .catch((cause) => {
                toast.error(
                  cause instanceof Error ? cause.message : "撤销失败，请重试"
                )
              })
          },
        },
      })
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "归档失败，请重试")
    }
  }
  const showDocument = documentOpen && Boolean(active)

  const preview = (reference: AgentReference) => {
    previewTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    openPreview(reference)
  }
  /** Loads a stored text source before opening the same preview used by conversation attachments. */
  const previewResource = (reference: AgentReference) => {
    resourceRead.current?.abort()
    if (
      reference.kind !== "file" ||
      reference.content ||
      reference.previewUrl ||
      !reference.workspacePath ||
      !resolvedWorkspaceId
    ) {
      preview(reference)
      return
    }
    const controller = new AbortController()
    resourceRead.current = controller
    void workspaceApi
      .readFile(resolvedWorkspaceId, reference.workspacePath, controller.signal)
      .then(
        (content) => {
          if (!controller.signal.aborted) preview({ ...reference, content })
        },
        (cause: Error) => {
          if (!controller.signal.aborted) toast.error(cause.message)
        }
      )
  }
  const openDocument = () => {
    previewTrigger.current = null
    openPreview(null)
  }
  const closeDocument = () => {
    setDocumentOpen(false)
    const trigger = previewTrigger.current
    if (trigger?.isConnected) trigger.focus()
    else workspaceTrigger.current?.focus()
  }
  const create = async () => {
    const createdId = await newSession()
    if (!createdId) return
    navigate(`/agent/chat/${createdId}`)
    setSearch("")
    setResourcesOpen(false)
    setOpenMobile(false)
  }

  const closeResources = () => {
    resourceRead.current?.abort()
    setResourcesOpen(false)
    workspaceTrigger.current?.focus()
  }
  const openChanges = (repository: AgentRepositoryChanges) => {
    previewTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    openRepository(repository)
  }
  const serviceWorkspace = workspaces.find(
    (item) => item.id === resolvedWorkspaceId
  )
  const shouldWatchServices = Boolean(
    active?.saved &&
    serviceWorkspace?.id &&
    (resourcesOpen || (showDocument && Boolean(activeServiceTab)))
  )
  const workspaceServices = useWorkspaceServices(
    serviceWorkspace?.id,
    active?.saved ? active.id : undefined,
    shouldWatchServices
  )
  const activeService = activeServiceTab
    ? (workspaceServices.services.find(
        (item) => item.jobId === activeServiceTab.service.jobId
      ) ?? activeServiceTab.service)
    : null
  const openService = (service: WorkspaceService) => {
    if (!serviceWorkspace?.id) return
    previewTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    openServiceTab(serviceWorkspace.id, service)
  }
  const handleKillService = (jobId: string) => {
    workspaceServices.removeService(jobId)
    closePreview(`service:${jobId}`)
  }
  const resources = active?.saved && resourcesOpen && !showDocument && (
    <AgentResources
      key={`${active.id}:${serviceWorkspace?.id ?? ""}`}
      session={active}
      workspaceId={serviceWorkspace?.id}
      liveMessages={live.sessionId === active.id ? live.messages : undefined}
      services={workspaceServices.services}
      servicesError={workspaceServices.error}
      onRefreshServices={workspaceServices.refresh}
      onKillService={handleKillService}
      onPreview={previewResource}
      onOpenDocument={openDocument}
      onOpenChanges={openChanges}
      onOpenService={openService}
      onClose={closeResources}
    />
  )
  const previewContent = (
    <AgentPreviewDrawer
      tabs={previewTabs}
      activeId={activePreview?.id ?? ""}
      documentName={active?.document?.name}
      onSelect={selectPreview}
      onCloseTab={(id) => {
        closePreview(id)
        if (previewTabs.length === 1)
          requestAnimationFrame(() => drawerTrigger.current?.focus())
      }}
      onHide={() => {
        setDocumentOpen(false)
        requestAnimationFrame(() => drawerTrigger.current?.focus())
      }}
    >
      {changes ? (
        <AgentChangesPreview
          key={changes.path}
          repository={changes}
          initialPath={
            activePreview?.kind === "changes" ? activePreview.path : undefined
          }
          onClose={closeDocument}
          onOpenFile={(file) =>
            openPreview({
              id: `file:${file.name}`,
              kind: "file",
              name: file.name,
              content: file.contents,
            })
          }
        />
      ) : activeServiceTab && activeService ? (
        <AgentServiceDetails
          key={`${activeServiceTab.workspaceId}:${activeService.jobId}`}
          workspaceId={activeServiceTab.workspaceId}
          service={activeService}
          statusError={workspaceServices.error}
          onChange={workspaceServices.refresh}
          onKilled={handleKillService}
          onClose={closeDocument}
        />
      ) : (
        <DocumentWorkspace
          key={active?.id ?? "draft"}
          onClose={closeDocument}
          filesOpen={filesOpen}
          onFilesOpenChange={setFilesOpen}
          workspaceFiles={workspaceTree.files}
          workspaceFilesLoading={workspaceTree.loading}
          workspaceFilesError={workspaceTree.error}
          onRetryWorkspaceFiles={workspaceTree.retry}
        />
      )}
    </AgentPreviewDrawer>
  )

  return (
    <>
      <InnerPanel>
        <AgentSidebar
          sessions={sessions}
          activeId={active?.id ?? null}
          liveRunningSessionId={live.activeRun ? live.sessionId : null}
          search={search}
          onSearchChange={setSearch}
          creating={creating}
          onCreate={() => void create()}
          onSelectSession={(session) => {
            if (listed.has(session.id)) openSession(session)
            else {
              dispatch({ type: "select", id: session.id })
              clearPreview()
            }
            if (session.id !== DRAFT_SESSION_ID) {
              navigate(`/agent/chat/${session.id}`)
            } else {
              navigate("/agent")
            }
            setResourcesOpen(false)
            setOpenMobile(false)
          }}
          onPinSession={togglePinSession}
          onArchiveSession={(session) => void handleArchiveSession(session)}
          onNavigateSettings={() => setOpenMobile(false)}
          historyLoading={history.loading}
          historyError={history.error}
          hasMoreHistory={history.hasMore}
          onRetryHistory={history.retry}
          onLoadMoreHistory={history.loadMore}
        />
      </InnerPanel>
      <HeaderActions>
        {active?.saved && (
          <>
            <Tabs
              value={sessionTab}
              onValueChange={(next) => {
                if (next === "chat" || next === "trace" || next === "graph") {
                  setSessionTab(next)
                }
              }}
            >
              <TabsList className="h-7">
                <TabsTrigger value="chat" className="px-2.5 text-xs">
                  对话
                </TabsTrigger>
                <TabsTrigger value="trace" className="px-2.5 text-xs">
                  轨迹
                </TabsTrigger>
                <TabsTrigger value="graph" className="px-2.5 text-xs">
                  拓扑
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <Separator orientation="vertical" className="my-auto h-4" />
          </>
        )}
        {active?.saved && (
          <Button
            ref={workspaceTrigger}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="会话资料"
            aria-expanded={resourcesOpen && !showDocument}
            aria-controls="agent-resources"
            className={resourcesOpen && !showDocument ? "bg-muted" : undefined}
            onClick={() => {
              if (showDocument) {
                setDocumentOpen(false)
                setResourcesOpen(true)
              } else setResourcesOpen(!resourcesOpen)
            }}
          >
            <ListFilterIcon aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="新建会话"
          aria-busy={creating}
          disabled={creating}
          onClick={create}
        >
          {creating ? (
            <Spinner
              aria-label="正在创建会话"
              className="motion-reduce:animate-none"
            />
          ) : (
            <PlusIcon aria-hidden="true" />
          )}
        </Button>
        {active && active.saved && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="会话操作"
                />
              }
            >
              <MoreHorizontalIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onClick={() => void handleArchiveSession(active)}
                >
                  <ArchiveIcon aria-hidden="true" />
                  归档会话
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {active && !showDocument && (
          <Button
            ref={drawerTrigger}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="文件预览抽屉"
            title={showDocument ? "收起预览" : "展开预览"}
            aria-expanded={showDocument}
            aria-controls="agent-preview"
            onClick={() => setDocumentOpen(!showDocument)}
          >
            <PanelRightIcon aria-hidden="true" />
          </Button>
        )}
      </HeaderActions>
      <div className="-m-4 flex min-h-0 flex-1 overflow-hidden">
        <section
          className="flex min-h-0 min-w-0 flex-1 flex-col"
          aria-label="Agent 会话"
        >
          {Boolean(active?.messages.length) && (
            <h1 className="sr-only">{active?.title}</h1>
          )}
          {active?.saved && sessionTab !== "chat" ? (
            <div className="min-h-0 flex-1 animate-in overflow-hidden duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none">
              <TraceWorkbench
                key={active.id}
                sessionId={active.id}
                embedded
                viewMode={sessionTab}
                onSwitchToChat={() => setSessionTab("chat")}
              />
            </div>
          ) : (
            // Wrapper replays the shared fade when switching back from 轨迹 / 拓扑.
            <div className="flex min-h-0 flex-1 animate-in flex-col duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none">
              <AgentConversation
                onPreview={preview}
                onOpenDocument={openDocument}
              />
            </div>
          )}
        </section>
        {!isMobile && (
          <SidePanel
            id="agent-resources"
            label="会话资料"
            open={resourcesOpen && !showDocument}
            initialWidth={resourcesWidth}
            minWidth={320}
            minMainWidth={0}
          >
            <div
              className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
              onKeyDown={(event) => {
                if (
                  event.key === "Escape" &&
                  !event.defaultPrevented &&
                  event.target instanceof Node &&
                  event.currentTarget.contains(event.target)
                ) {
                  event.preventDefault()
                  closeResources()
                }
              }}
            >
              {resources}
            </div>
          </SidePanel>
        )}
      </div>
      <DetailPanel open={showDocument && !isMobile}>
        {!isMobile && previewContent}
      </DetailPanel>
      {isMobile && (
        <Sheet
          open={showDocument || resourcesOpen}
          onOpenChange={(open) => {
            if (showDocument) setDocumentOpen(open)
            else if (!open) closeResources()
          }}
        >
          <SheetContent
            showCloseButton={false}
            className="gap-0 data-[side=right]:w-full"
          >
            <SheetTitle className="sr-only">
              {showDocument
                ? changes
                  ? "代码变更"
                  : activeServiceTab
                    ? "服务详情"
                    : "文件预览"
                : "会话资料"}
            </SheetTitle>
            {showDocument ? (
              previewContent
            ) : (
              <div
                id="agent-resources"
                className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
              >
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="关闭资料"
                    onClick={closeResources}
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                </div>
                {resources}
              </div>
            )}
          </SheetContent>
        </Sheet>
      )}
    </>
  )
}
