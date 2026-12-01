import { useRef, useState } from "react"
import { Link } from "react-router"
import {
  MessageSquareIcon,
  MoreHorizontalIcon,
  PlusIcon,
  ListFilterIcon,
  PanelRightIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { SidePanel } from "@/components/shared/side-panel"
import { InnerPanel } from "@/components/app-shell/inner-panel"
import {
  InnerNavButton,
  innerNavRowClassName,
} from "@/components/app-shell/inner-sidebar-nav"
import { HeaderActions } from "@/components/app-shell/header-actions"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useIsMobile } from "@/hooks/use-mobile"
import { useSidebar } from "@/components/ui/sidebar"
import { AgentConversation } from "./agent-conversation"
import { DocumentWorkspace } from "./document-workspace"
import { AgentResources } from "./agent-resources"
import { AgentChangesPreview } from "./agent-changes-preview"
import { DetailPanel } from "@/components/app-shell/detail-panel"
import { AgentPreviewDrawer } from "./agent-preview-drawer"
import type { AgentRepositoryChanges } from "./agent-resources-data"
import { useAgentWorkspace } from "./agent-provider"
import type { AgentReference } from "./agent-state"
import { useSessionHistory } from "./use-session-history"

const resourcesWidth = () => 320

/** 会话、对话与文档分区复用现有导航，保持其他业务模块的布局不变。 */
export function AgentWorkspace() {
  const {
    state,
    active,
    dispatch,
    newSession,
    openSession,
    creating,
    documentOpen,
    setDocumentOpen,
    previewReference,
    openPreview,
    openChanges: openRepository,
    previewTabs,
    activePreview,
    selectPreview,
    closePreview,
    clearPreview,
  } = useAgentWorkspace()
  const history = useSessionHistory()
  const [search, setSearch] = useState("")
  const [deleting, setDeleting] = useState(false)
  const [resourcesSession, setResourcesSession] = useState<string | null>(null)
  const resourcesOpen = Boolean(active && resourcesSession === active.id)
  const setResourcesOpen = (open: boolean) =>
    setResourcesSession(open ? (active?.id ?? null) : null)
  const changes =
    activePreview?.kind === "changes" ? activePreview.repository : null
  const drawerTrigger = useRef<HTMLButtonElement>(null)
  const workspaceTrigger = useRef<HTMLButtonElement>(null)
  const previewTrigger = useRef<HTMLElement | null>(null)
  const { setOpenMobile } = useSidebar()
  const isMobile = useIsMobile()
  const listed = new Set(history.sessions.map((session) => session.id))
  const sessions = [
    ...state.sessions.filter(
      (session) => session.saved === "created" && !listed.has(session.id)
    ),
    ...history.sessions.map(
      (record) =>
        state.sessions.find((session) => session.id === record.id) ?? record
    ),
    ...state.sessions.filter((session) => !session.saved),
  ].filter((session) =>
    session.title
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase())
  )
  const showDocument = documentOpen && Boolean(active)

  const preview = (reference: AgentReference) => {
    previewTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    openPreview(reference)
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
    if (!(await newSession())) return
    setSearch("")
    setResourcesOpen(false)
    setOpenMobile(false)
  }

  const closeResources = () => {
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
  const resources = active && (
    <AgentResources
      session={active}
      onPreview={preview}
      onOpenDocument={openDocument}
      onOpenChanges={openChanges}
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
      ) : (
        <DocumentWorkspace
          key={`${active?.id}:${previewReference?.id ?? "draft"}`}
          onClose={closeDocument}
        />
      )}
    </AgentPreviewDrawer>
  )

  return (
    <>
      <InnerPanel>
        <div className="flex flex-col gap-3 p-3">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="搜索会话"
              placeholder="搜索会话"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <InputGroupAddon align="inline-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="清除搜索"
                  onClick={() => setSearch("")}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>
        <nav
          aria-label="会话列表"
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
        >
          {sessions.map((session) => (
            <InnerNavButton
              key={session.id}
              type="button"
              item={{
                label: session.title,
                icon: <MessageSquareIcon aria-hidden="true" />,
              }}
              isActive={session.id === active?.id}
              onClick={() => {
                if (listed.has(session.id)) openSession(session)
                else {
                  dispatch({ type: "select", id: session.id })
                  clearPreview()
                }
                setResourcesOpen(false)
                setOpenMobile(false)
              }}
            />
          ))}
          {history.loading && (
            <div role="status" aria-label="正在加载会话">
              <Skeleton className="h-8 w-full motion-reduce:animate-none" />
            </div>
          )}
          {history.error && (
            <div role="alert" className="flex flex-col items-start gap-1">
              <p className="text-sm text-destructive">{history.error}</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={history.retry}
              >
                重试
              </Button>
            </div>
          )}
          {history.nextCursor && !history.loading && !history.error && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={history.loadMore}
            >
              加载更多会话
            </Button>
          )}
          {!sessions.length && !history.loading && !history.error && (
            <div className="flex flex-col items-center gap-3 p-4 text-center">
              <p className="text-sm text-muted-foreground">
                {search ? "未找到会话" : "暂无历史会话"}
              </p>
              {search ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSearch("")}
                >
                  清除搜索
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={create}
                  disabled={creating}
                >
                  新建会话
                </Button>
              )}
            </div>
          )}
        </nav>
        <div className="shrink-0 border-t border-border p-2">
          <Link
            to="/agent/settings/models"
            onClick={() => setOpenMobile(false)}
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              innerNavRowClassName(false)
            )}
          >
            <SettingsIcon aria-hidden="true" />
            Agent 设置
          </Link>
        </div>
      </InnerPanel>
      <HeaderActions>
        {active && (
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
        {active && !active.saved && (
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
                  variant="destructive"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2Icon aria-hidden="true" />
                  删除会话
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
          <AgentConversation
            onPreview={preview}
            onOpenDocument={openDocument}
          />
        </section>
        {!isMobile && (
          <SidePanel
            id="agent-resources"
            label="资料区域"
            open={resourcesOpen && !showDocument}
            initialWidth={resourcesWidth}
            minWidth={320}
            minMainWidth={0}
          >
            <div
              className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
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
              {showDocument ? (changes ? "代码变更" : "文件预览") : "会话资料"}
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
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>删除会话？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除“{active?.title}”的消息、引用和文档草稿。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (active) dispatch({ type: "delete", id: active.id })
                clearPreview()
                setResourcesOpen(false)
                setDeleting(false)
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
