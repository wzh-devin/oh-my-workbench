import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { Link } from "react-router"
import {
  ArchiveIcon,
  BrainCircuitIcon,
  ClockIcon,
  FolderIcon,
  FolderOpenIcon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { toast } from "sonner"
import { cn } from "cn"
import { innerNavRowClassName } from "@/components/app-shell/inner-sidebar-nav"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Badge } from "@/components/reui/badge"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { useAgentWorkspace } from "../hooks/agent-provider"
import { isAgentMessageRunning, type AgentSession } from "../model/agent-state"
import { WorkspaceEnvironmentDialog } from "./workspace-environment-dialog"
import styles from "../styles/agent-sidebar.module.css"

export type SidebarSessionItem = {
  id: string
  title: string
  saved?: "created" | "opened"
  archivedAt?: string
  pinned?: boolean
  workspaceId?: string
  messages?: AgentSession["messages"]
}

type SessionRowProps = {
  session: SidebarSessionItem
  isActive: boolean
  isRunning: boolean
  onSelect: () => void
  onPin?: () => void
  onArchive?: () => void
}

/** 单条会话行：复用工作台既有 innerNavRowClassName 激活样式，保持全站菜单视觉一致。 */
function SessionRow({
  session,
  isActive,
  isRunning,
  onSelect,
  onPin,
  onArchive,
}: SessionRowProps) {
  const hasMenu = Boolean(onPin || onArchive)
  return (
    <div className={styles.sessionRow}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-current={isActive ? "location" : undefined}
        title={session.title}
        className={cn(innerNavRowClassName(isActive), hasMenu && "pr-7")}
        onClick={onSelect}
      >
        <span className="min-w-0 flex-1 truncate text-left">
          {session.title}
        </span>
        {isRunning && (
          <span
            className={`${styles.liveDot} bg-sky-500 dark:bg-sky-400`}
            aria-label="正在运行"
          />
        )}
      </Button>
      {hasMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className={styles.rowMenuBtn}
                aria-label={`会话“${session.title}”操作`}
              />
            }
          >
            <MoreHorizontalIcon aria-hidden="true" className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="bottom" sideOffset={4}>
            <DropdownMenuGroup>
              {onPin && (
                <DropdownMenuItem onClick={onPin}>
                  {session.pinned ? (
                    <>
                      <PinOffIcon aria-hidden="true" />
                      取消置顶
                    </>
                  ) : (
                    <>
                      <PinIcon aria-hidden="true" />
                      置顶会话
                    </>
                  )}
                </DropdownMenuItem>
              )}
              {onArchive && (
                <DropdownMenuItem onClick={onArchive}>
                  <ArchiveIcon aria-hidden="true" />
                  归档会话
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

export type AgentSidebarProps = {
  sessions: SidebarSessionItem[]
  activeId: string | null
  liveRunningSessionId: string | null
  search: string
  onSearchChange: (value: string) => void
  creating: boolean
  onCreate: () => void
  onSelectSession: (session: SidebarSessionItem) => void
  onPinSession: (id: string) => void
  onArchiveSession: (session: SidebarSessionItem) => void
  onNavigateSettings: () => void
  historyLoading: boolean
  historyError: string
  hasMoreHistory: boolean
  onRetryHistory: () => void
  onLoadMoreHistory: () => void
}

/** 按工作区组织会话，底部分别进入模型配置和其他 Agent 设置。 */
export function AgentSidebar({
  sessions,
  activeId,
  liveRunningSessionId,
  search,
  onSearchChange,
  creating,
  onCreate,
  onSelectSession,
  onPinSession,
  onArchiveSession,
  onNavigateSettings,
  historyLoading,
  historyError,
  hasMoreHistory,
  onRetryHistory,
  onLoadMoreHistory,
}: AgentSidebarProps) {
  const {
    workspaces,
    workspacesLoading,
    workspacesError,
    retryWorkspaces,
    selectedWorkspaceId,
    selectWorkspace,
    createWorkspace,
    archiveWorkspace,
    restoreWorkspace,
    setDefaultWorkspace,
    creatingWorkspace,
  } = useAgentWorkspace()
  const reduced = Boolean(useReducedMotion())
  const searchInputRef = useRef<HTMLInputElement>(null)
  const nameInputId = useId()
  const [workspacesGroupOpen, setWorkspacesGroupOpen] = useState(true)
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({})
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [environmentTarget, setEnvironmentTarget] = useState<{
    id: string
    name: string
  } | null>(null)
  const [workspaceName, setWorkspaceName] = useState("")

  // 支持 ⌘K / Ctrl+K 快捷聚焦会话搜索框
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLocaleLowerCase() === "k"
      ) {
        event.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  // 列表滚到底部时自动拉取下一页会话，代替显式的"加载更多"按钮
  const historyEndRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const target = historyEndRef.current
    if (!target || historyLoading || historyError) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onLoadMoreHistory()
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [hasMoreHistory, historyLoading, historyError, onLoadMoreHistory])

  const isRunning = (session: SidebarSessionItem) =>
    session.id === liveRunningSessionId ||
    Boolean(session.messages?.some(isAgentMessageRunning))

  const hasSearch = Boolean(search.trim())
  const pinnedSessions = sessions.filter((session) => session.pinned)
  const unpinnedSessions = sessions.filter((session) => !session.pinned)

  const workspaceGroups = workspaces.map((workspace) => ({
    workspace,
    items: unpinnedSessions.filter(
      (session) => session.workspaceId === workspace.id
    ),
  }))
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id))
  const detachedResults = hasSearch
    ? unpinnedSessions.filter(
        (session) => !workspaceIds.has(session.workspaceId ?? "")
      )
    : []

  const toggleFolder = (
    id: string,
    hasItems: boolean,
    currentlyOpen: boolean
  ) => {
    selectWorkspace(id)
    if (!hasItems) {
      setOpenFolders((prev) => {
        if (!(id in prev)) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
      return
    }
    setOpenFolders((prev) => ({ ...prev, [id]: !currentlyOpen }))
  }

  const isWorkspacesExpanded = hasSearch || workspacesGroupOpen

  const handleCreateWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const created = await createWorkspace(workspaceName)
    if (!created) return
    setWorkspacesGroupOpen(true)
    setOpenFolders((prev) => ({ ...prev, [created.id]: true }))
    setWorkspaceName("")
    setCreateDialogOpen(false)
    toast.success(`已创建工作区“${created.name}”`)
  }

  /** 将工作区移入归档桶（保留文件），并提供一键撤销恢复。 */
  const handleArchiveWorkspace = async (id: string) => {
    const archived = await archiveWorkspace(id)
    if (!archived) return
    setOpenFolders((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
    toast.success(`已归档工作区“${archived.name}”`, {
      action: {
        label: "撤销",
        onClick: () => {
          if (!archived.version) return
          void restoreWorkspace(archived.id, archived.version).then(
            (restored) => {
              if (restored) toast.success(`已恢复工作区“${restored.name}”`)
            }
          )
        },
      },
    })
  }

  const renderRow = (session: SidebarSessionItem, sectionId: string) => (
    <SessionRow
      key={`${sectionId}-${session.id}`}
      session={session}
      isActive={session.id === activeId}
      isRunning={isRunning(session)}
      onSelect={() => {
        if (session.workspaceId && workspaceIds.has(session.workspaceId))
          selectWorkspace(session.workspaceId)
        onSelectSession(session)
      }}
      onPin={() => onPinSession(session.id)}
      onArchive={() => onArchiveSession(session)}
    />
  )

  return (
    <div className={styles.sidebar}>
      <div className={styles.header}>
        <div className={styles.searchWrap}>
          <SearchIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <input
            ref={searchInputRef}
            maxLength={200}
            type="text"
            aria-label="搜索会话"
            placeholder="搜索会话…"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            className={styles.searchInput}
          />
          {search ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="清除搜索"
              onClick={() => onSearchChange("")}
            >
              <XIcon aria-hidden="true" className="size-3" />
            </Button>
          ) : (
            <kbd className={styles.kbd} aria-hidden="true">
              ⌘K
            </kbd>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-0.5 px-2 pb-1" aria-label="快捷入口">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={creating}
          aria-busy={creating}
          className={innerNavRowClassName(false)}
          onClick={() => {
            if (selectedWorkspaceId) {
              setWorkspacesGroupOpen(true)
              setOpenFolders((prev) => ({
                ...prev,
                [selectedWorkspaceId]: true,
              }))
            }
            onCreate()
          }}
        >
          {creating ? (
            <Spinner
              aria-label="正在创建会话"
              className="size-4 motion-reduce:animate-none"
            />
          ) : (
            <SquarePenIcon aria-hidden="true" className="opacity-70" />
          )}
          <span className="truncate">新建会话</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={innerNavRowClassName(false)}
          onClick={() => toast.info("定时任务功能规划中")}
        >
          <ClockIcon aria-hidden="true" className="opacity-70" />
          <span className="truncate">定时任务</span>
        </Button>
      </div>

      <Separator className="my-1" />

      <nav aria-label="会话列表" className={styles.scroll}>
        <AnimatePresence initial={false}>
          {pinnedSessions.length > 0 && (
            <motion.section
              key="pinned"
              aria-label="置顶会话"
              initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={
                reduced
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      height: 0,
                      transition: { duration: motionTokens.duration.exit },
                    }
              }
              transition={
                reduced ? { duration: 0 } : motionTokens.spring.smooth
              }
            >
              <div className={styles.groupHeader}>
                <span className="text-xs font-medium text-muted-foreground">
                  置顶
                </span>
              </div>
              <div className={styles.groupBody}>
                {pinnedSessions.map((session) => renderRow(session, "pinned"))}
              </div>
              <Separator className="my-2" />
            </motion.section>
          )}
        </AnimatePresence>

        <section aria-label="工作区分组">
          <div className={styles.groupHeader}>
            <button
              type="button"
              className={styles.groupHeaderBtn}
              aria-expanded={isWorkspacesExpanded}
              onClick={() => setWorkspacesGroupOpen((value) => !value)}
            >
              <span className="truncate">工作区</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="新建工作区"
              onClick={() => setCreateDialogOpen(true)}
            >
              <PlusIcon aria-hidden="true" className="size-3.5" />
            </Button>
          </div>

          <AnimatePresence initial={false}>
            {isWorkspacesExpanded && (
              <motion.div
                key="workspaces-body"
                className={styles.groupBody}
                initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={
                  reduced
                    ? { opacity: 0, transition: { duration: 0 } }
                    : {
                        opacity: 0,
                        height: 0,
                        transition: { duration: motionTokens.duration.exit },
                      }
                }
                transition={
                  reduced ? { duration: 0 } : motionTokens.spring.smooth
                }
              >
                {workspacesLoading && !workspaces.length && (
                  <Skeleton
                    role="status"
                    aria-label="正在加载工作区"
                    className="h-7 w-full"
                  />
                )}
                {workspacesError && (
                  <div role="alert" className="flex flex-col items-start gap-1">
                    <p className="text-xs text-destructive">
                      {workspacesError}
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={retryWorkspaces}
                    >
                      重试工作区
                    </Button>
                  </div>
                )}
                {!workspacesLoading &&
                  !workspacesError &&
                  !workspaces.length && (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      暂无工作区
                    </p>
                  )}
                {workspaceGroups.map(({ workspace, items }) => {
                  const containsActive = items.some(
                    (session) => session.id === activeId
                  )
                  const isOpen = hasSearch
                    ? items.length > 0
                    : (openFolders[workspace.id] ??
                      (containsActive || workspace.isDefault))
                  const FolderGlyph = isOpen ? FolderOpenIcon : FolderIcon
                  const isSelected = selectedWorkspaceId === workspace.id
                  return (
                    <div key={workspace.id} className="flex flex-col gap-0.5">
                      <div className={styles.sessionRow}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-expanded={isOpen}
                          className={cn(
                            innerNavRowClassName(isSelected),
                            "pr-7",
                            !isSelected &&
                              "aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:bg-muted aria-expanded:hover:text-foreground"
                          )}
                          onClick={() =>
                            toggleFolder(workspace.id, items.length > 0, isOpen)
                          }
                        >
                          <FolderGlyph
                            aria-hidden="true"
                            className="shrink-0 opacity-70"
                          />
                          <span className="min-w-0 flex-1 truncate text-left">
                            {workspace.name}
                          </span>
                          {workspace.isDefault && (
                            <Badge variant="secondary">默认</Badge>
                          )}
                          {items.length > 0 && (
                            <span className={styles.countMeta}>
                              {items.length}
                            </span>
                          )}
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                className={styles.rowMenuBtn}
                                aria-label={`工作区“${workspace.name}”操作`}
                              />
                            }
                          >
                            <MoreHorizontalIcon
                              aria-hidden="true"
                              className="size-3.5"
                            />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            side="bottom"
                            sideOffset={4}
                          >
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                onClick={() => setEnvironmentTarget(workspace)}
                              >
                                <SettingsIcon aria-hidden="true" />
                                沙箱环境
                              </DropdownMenuItem>
                              {!workspace.isDefault && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    void setDefaultWorkspace(workspace)
                                  }
                                >
                                  <FolderIcon aria-hidden="true" />
                                  设为默认工作区
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                onClick={() =>
                                  void handleArchiveWorkspace(workspace.id)
                                }
                              >
                                <ArchiveIcon aria-hidden="true" />
                                归档工作区
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <AnimatePresence initial={false}>
                        {isOpen && items.length > 0 && (
                          <motion.div
                            key={`folder-${workspace.id}`}
                            className={styles.nestedList}
                            initial={
                              reduced
                                ? { opacity: 0 }
                                : { opacity: 0, height: 0 }
                            }
                            animate={{ opacity: 1, height: "auto" }}
                            exit={
                              reduced
                                ? { opacity: 0, transition: { duration: 0 } }
                                : {
                                    opacity: 0,
                                    height: 0,
                                    transition: {
                                      duration: motionTokens.duration.exit,
                                    },
                                  }
                            }
                            transition={
                              reduced
                                ? { duration: 0 }
                                : motionTokens.spring.smooth
                            }
                          >
                            {items.map((session) =>
                              renderRow(session, `folder-${workspace.id}`)
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </section>
        <div className={styles.groupBody}>
          {detachedResults.map((session) => renderRow(session, "search"))}
          {historyLoading && (
            <div
              role="status"
              aria-label="正在加载会话"
              className="flex flex-col gap-1.5 px-2 py-1"
            >
              <Skeleton className="h-7 w-full motion-reduce:animate-none" />
              <Skeleton className="h-7 w-4/5 motion-reduce:animate-none" />
            </div>
          )}
          {historyError && (
            <div
              role="alert"
              className="flex flex-col items-start gap-1 px-2 py-1"
            >
              <p className="text-xs text-destructive">{historyError}</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRetryHistory}
              >
                重试会话
              </Button>
            </div>
          )}
          {hasMoreHistory && <div ref={historyEndRef} aria-hidden />}
          {hasSearch &&
            !sessions.length &&
            !historyLoading &&
            !historyError && (
              <div className="flex flex-col items-center gap-2 px-3 py-4 text-center">
                <p className="text-xs text-muted-foreground">
                  未找到匹配的会话
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onSearchChange("")}
                >
                  清除搜索
                </Button>
              </div>
            )}
        </div>
      </nav>

      <div className={styles.footer}>
        {[
          {
            href: "/agent/settings/models",
            label: "模型设置",
            icon: BrainCircuitIcon,
          },
          { href: "/agent/settings", label: "Agent 设置", icon: SettingsIcon },
        ].map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            to={href}
            onClick={onNavigateSettings}
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              innerNavRowClassName(false)
            )}
          >
            <Icon aria-hidden="true" className="opacity-70" />
            <span>{label}</span>
          </Link>
        ))}
      </div>

      {environmentTarget && (
        <WorkspaceEnvironmentDialog
          workspace={environmentTarget}
          onClose={() => setEnvironmentTarget(null)}
          onSaved={retryWorkspaces}
        />
      )}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建工作区</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleCreateWorkspace}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={nameInputId}>工作区名称</Label>
              <Input
                id={nameInputId}
                required
                maxLength={60}
                placeholder="例如：产品需求、后端服务"
                value={workspaceName}
                onChange={(event) => setWorkspaceName(event.target.value)}
              />
            </div>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>
                取消
              </DialogClose>
              <Button
                type="submit"
                disabled={!workspaceName.trim() || creatingWorkspace}
              >
                {creatingWorkspace ? "创建中…" : "创建"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
