import { ChevronDownIcon, LinkIcon } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import { AGENT_PAGES, type ApprovalMode } from "../../model/agent-state"
import {
  AGENT_PAGE_ICONS,
  APPROVAL_OPTIONS,
  WORKSPACE_OPTIONS,
} from "../../model/composer-options"
import styles from "../../styles/agent-composer.module.css"

/** 工具栏左侧审批权限选择器：请求批准 / 帮我审批 / 完全访问。 */
export function AgentApprovalPicker() {
  const { active, dispatch } = useAgentWorkspace()
  if (!active) return null

  const approvalMode: ApprovalMode = active.approvalMode ?? "ask"
  const currentApproval =
    APPROVAL_OPTIONS.find((item) => item.value === approvalMode) ??
    APPROVAL_OPTIONS[0]
  const ApprovalIcon = currentApproval.icon

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className={styles.pillBtn}
            aria-label={`审批权限：${currentApproval.label}`}
          />
        }
      >
        <ApprovalIcon aria-hidden="true" className="size-4 shrink-0" />
        <span>{currentApproval.label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-64 p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel>审批权限</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={approvalMode}
            onValueChange={(value) => {
              if (value === "ask" || value === "auto" || value === "full") {
                dispatch({ type: "approvalMode", id: active.id, value })
              }
            }}
          >
            {APPROVAL_OPTIONS.map((option) => (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                className="items-start py-1.5"
              >
                <option.icon
                  aria-hidden="true"
                  className="mt-0.5 size-4 text-muted-foreground"
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="leading-none font-medium">
                    {option.label}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {option.description}
                  </span>
                </div>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const QUICK_VIEWS = Object.entries(AGENT_PAGES).map(([key, page]) => ({
  id: key,
  name: page.name,
  href: page.href,
}))

/** 双层输入卡片下方的融合托盘：左侧工作区选择（发消息后锁定），右侧快捷视图引用。 */
export function AgentComposerTray() {
  const { active, dispatch, live, workspaces, selectWorkspace } =
    useAgentWorkspace()
  if (!active) return null

  const workspaceId = active.workspaceId ?? workspaces[0]?.id ?? "default"
  const currentWorkspace =
    workspaces.find((item) => item.id === workspaceId) ??
    workspaces[0] ??
    WORKSPACE_OPTIONS[0]
  const WorkspaceIcon = currentWorkspace.icon

  // 会话一旦发送消息，工作区即固定，不可再切换。
  const isWorkspaceLocked = active.saved
    ? live.messages.length > 0 || live.sending
    : active.messages.length > 0

  const attachedPages = new Map(
    active.references
      .filter((item) => item.kind === "page")
      .map((item) => [item.href, item.id])
  )

  const toggleQuickPage = (page: (typeof QUICK_VIEWS)[number]) => {
    const existingId = attachedPages.get(page.href)
    if (existingId) {
      dispatch({ type: "detach", id: active.id, referenceId: existingId })
      return
    }
    if (active.references.length >= 8) return
    dispatch({
      type: "attach",
      id: active.id,
      reference: {
        id: crypto.randomUUID(),
        kind: "page",
        name: page.name,
        href: page.href,
      },
    })
  }

  return (
    <div className={styles.tray} aria-label="工作区与快捷视图">
      {isWorkspaceLocked ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                className={styles.trayStatic}
                aria-label={`工作区已固定：${currentWorkspace.name}`}
              />
            }
          >
            <WorkspaceIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="max-w-44 truncate">{currentWorkspace.name}</span>
          </TooltipTrigger>
          <TooltipContent side="top">
            当前会话已固定在此工作区
          </TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className={styles.trayBtn}
                aria-label={`选择工作区：${currentWorkspace.name}`}
              />
            }
          >
            <WorkspaceIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="max-w-44 truncate">{currentWorkspace.name}</span>
            <ChevronDownIcon
              aria-hidden="true"
              className="size-3 shrink-0 text-muted-foreground"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            sideOffset={8}
            className="w-48 rounded-xl p-1"
          >
            <DropdownMenuRadioGroup
              value={currentWorkspace.id}
              onValueChange={(value) => {
                if (typeof value === "string" && value) {
                  dispatch({ type: "workspace", id: active.id, value })
                  selectWorkspace(value)
                }
              }}
            >
              {workspaces.map((item) => (
                <DropdownMenuRadioItem
                  key={item.id}
                  value={item.id}
                  className="rounded-lg py-1.5"
                >
                  <item.icon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <div className={styles.quickApps}>
        <span className="hidden sm:inline">快捷引用</span>
        <div className={styles.quickAppIcons}>
          {QUICK_VIEWS.map((view) => {
            const ViewIcon = AGENT_PAGE_ICONS[view.href] ?? LinkIcon
            const isAttached = attachedPages.has(view.href)
            return (
              <Tooltip key={view.href}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className={styles.quickAppBtn}
                      data-active={isAttached ? "true" : undefined}
                      aria-label={
                        isAttached
                          ? `取消引用${view.name}`
                          : `引用${view.name}视图`
                      }
                      aria-pressed={isAttached}
                      onClick={() => toggleQuickPage(view)}
                    />
                  }
                >
                  <ViewIcon aria-hidden="true" className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="top">
                  {isAttached ? `已引用 ${view.name}` : `引用 ${view.name}`}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </div>
    </div>
  )
}
