import { useState } from "react"
import { Menu } from "@base-ui/react/menu"
import {
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  ListChecksIcon,
  PlusIcon,
  UploadIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import pickerStyles from "@/components/arc/model-picker/model-picker.module.css"
import {
  DropdownMenu,
  DropdownMenuContent,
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
import { AppDirectoryStatus, MentionIcon } from "./agent-mention-popover"
import { type ApprovalMode } from "../../model/agent-state"
import { APPROVAL_OPTIONS } from "../../model/composer-options"
import styles from "../../styles/agent-composer.module.css"

/** 工具栏左侧「+」扩展菜单：收拢上传文件、计划模式开关等操作，保持输入栏简洁并复用同源 Menu 动效。 */
export function AgentComposerPlusMenu({
  uploadDisabled,
  planMode,
  planDisabled,
  onUploadFile,
  onTogglePlanMode,
}: {
  uploadDisabled: boolean
  planMode: boolean
  planDisabled: boolean
  onUploadFile: () => void
  onTogglePlanMode: () => void
}) {
  const reduced = Boolean(useReducedMotion())
  const [hoveredKey, setHoveredKey] = useState<"upload" | "plan" | null>(null)

  return (
    <Menu.Root
      onOpenChange={(open) => {
        if (!open) setHoveredKey(null)
      }}
    >
      <Menu.Trigger className={styles.iconBtn} aria-label="更多操作">
        <PlusIcon aria-hidden="true" className="size-4" />
      </Menu.Trigger>

      <Menu.Portal>
        <Menu.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className={pickerStyles.positioner}
        >
          <Menu.Popup
            className={pickerStyles.menu}
            style={{ width: 172 }}
            onMouseLeave={() => setHoveredKey(null)}
          >
            <div className={pickerStyles.list}>
              <Menu.Item
                disabled={uploadDisabled}
                closeOnClick
                onClick={onUploadFile}
                onMouseEnter={() => setHoveredKey("upload")}
                onFocus={() => setHoveredKey("upload")}
                className={`${pickerStyles.row} data-[disabled]:cursor-default data-[disabled]:opacity-45`}
              >
                {hoveredKey === "upload" && (
                  <motion.span
                    layoutId="composer-plus-highlight"
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-lg bg-foreground/[0.06]"
                    transition={
                      reduced ? { duration: 0 } : motionTokens.spring.snappy
                    }
                  />
                )}
                <UploadIcon
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="relative z-10 size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="relative z-10 flex-1 text-xs font-medium text-foreground">
                  上传文件
                </span>
              </Menu.Item>

              <Menu.Item
                disabled={planDisabled}
                closeOnClick
                onClick={onTogglePlanMode}
                onMouseEnter={() => setHoveredKey("plan")}
                onFocus={() => setHoveredKey("plan")}
                className={`${pickerStyles.row} data-[disabled]:cursor-default data-[disabled]:opacity-45`}
              >
                {hoveredKey === "plan" && (
                  <motion.span
                    layoutId="composer-plus-highlight"
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-lg bg-foreground/[0.06]"
                    transition={
                      reduced ? { duration: 0 } : motionTokens.spring.snappy
                    }
                  />
                )}
                <ListChecksIcon
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className={
                    planMode
                      ? "relative z-10 size-3.5 shrink-0 text-foreground"
                      : "relative z-10 size-3.5 shrink-0 text-muted-foreground"
                  }
                />
                <span className="relative z-10 flex-1 text-xs font-medium text-foreground">
                  {planMode ? "关闭计划模式" : "开启计划模式"}
                </span>
                {planMode && (
                  <CheckIcon
                    aria-hidden="true"
                    className="relative z-10 size-3.5 shrink-0 text-foreground"
                  />
                )}
              </Menu.Item>
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** 工具栏左侧审批权限选择器：复用与模型选择器同源的 Base UI Menu 过渡、单滑块悬停高亮与图标交叉淡入动效。 */
export function AgentApprovalPicker() {
  const { active, dispatch } = useAgentWorkspace()
  const reduced = Boolean(useReducedMotion())
  const [hoveredValue, setHoveredValue] = useState<ApprovalMode | null>(null)
  if (!active) return null

  const approvalMode: ApprovalMode = active.approvalMode ?? "ask"
  const currentApproval =
    APPROVAL_OPTIONS.find((item) => item.value === approvalMode) ??
    APPROVAL_OPTIONS[0]
  const ApprovalIcon = currentApproval.icon

  return (
    <Menu.Root
      onOpenChange={(open) => {
        if (!open) setHoveredValue(null)
      }}
    >
      <Menu.Trigger
        className={pickerStyles.trigger}
        aria-label={`审批权限：${currentApproval.label}`}
      >
        <span className={pickerStyles.triggerMark} aria-hidden="true">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={currentApproval.value}
              className={pickerStyles.triggerMarkLayer}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={
                reduced
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      transition: { duration: motionTokens.duration.instant },
                    }
              }
              transition={
                reduced ? { duration: 0 } : motionTokens.spring.snappy
              }
            >
              <ApprovalIcon className="size-4 shrink-0" strokeWidth={1.75} />
            </motion.span>
          </AnimatePresence>
        </span>
        <span className="hidden font-medium whitespace-nowrap sm:inline">
          {currentApproval.label}
        </span>
        <ChevronDownIcon aria-hidden="true" className={pickerStyles.chevron} />
      </Menu.Trigger>

      <Menu.Portal>
        <Menu.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className={pickerStyles.positioner}
        >
          <Menu.Popup
            className={pickerStyles.menu}
            style={{ width: 244 }}
            onMouseLeave={() => setHoveredValue(null)}
          >
            <Menu.RadioGroup
              value={approvalMode}
              onValueChange={(value) => {
                if (value === "ask" || value === "auto" || value === "full") {
                  dispatch({ type: "approvalMode", id: active.id, value })
                }
              }}
              className={pickerStyles.list}
            >
              {APPROVAL_OPTIONS.map((option) => {
                const selected = option.value === approvalMode
                const highlighted = hoveredValue === option.value
                return (
                  <Menu.RadioItem
                    key={option.value}
                    value={option.value}
                    closeOnClick
                    onMouseEnter={() => setHoveredValue(option.value)}
                    onFocus={() => setHoveredValue(option.value)}
                    className={pickerStyles.item}
                  >
                    {highlighted && (
                      <motion.span
                        layoutId="approval-picker-highlight"
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-lg bg-foreground/[0.06]"
                        transition={
                          reduced ? { duration: 0 } : motionTokens.spring.snappy
                        }
                      />
                    )}
                    <option.icon
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className={
                        selected
                          ? "relative z-10 size-3.5 shrink-0 text-foreground"
                          : "relative z-10 size-3.5 shrink-0 text-muted-foreground"
                      }
                    />
                    <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-xs leading-snug font-medium text-foreground">
                        {option.label}
                      </span>
                      <span className="truncate text-xs leading-snug text-muted-foreground">
                        {option.description}
                      </span>
                    </div>
                    <Menu.RadioItemIndicator className="relative z-10 flex size-3.5 shrink-0 items-center justify-center text-foreground">
                      <CheckIcon aria-hidden="true" className="size-3.5" />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                )
              })}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** 草稿可选工作区，已保存会话显示服务器绑定，右侧提供快捷引用。 */
export function AgentComposerTray() {
  const {
    active,
    dispatch,
    resolvedWorkspaceId,
    workspaces,
    selectWorkspace,
    workspacesLoading,
    apps,
  } = useAgentWorkspace()
  if (!active) return null

  const currentWorkspace = workspaces.find(
    (item) => item.id === resolvedWorkspaceId
  )
  const WorkspaceIcon = currentWorkspace?.icon ?? FolderIcon
  const workspaceName =
    currentWorkspace?.name ??
    (workspacesLoading
      ? "正在加载工作区"
      : resolvedWorkspaceId
        ? "工作区不可用"
        : "无工作区")

  const attachedPages = new Map(
    active.references
      .filter((item) => item.kind === "page")
      .map((item) => [item.href, item.id])
  )

  /** 用目录标识切换应用引用，链接只用于站内导航。 */
  const toggleQuickPage = (page: (typeof apps)[number]) => {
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
        appId: page.id,
        name: page.name,
        href: page.href,
      },
    })
  }

  return (
    <div className={styles.tray} aria-label="工作区与快捷视图">
      {active.saved || workspaces.length === 0 ? (
        <Tooltip>
          <TooltipTrigger render={<span className={styles.trayStatic} />}>
            <WorkspaceIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="max-w-44 truncate">{workspaceName}</span>
          </TooltipTrigger>
          <TooltipContent side="top">{workspaceName}</TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className={styles.trayBtn}
                aria-label={`选择工作区：${workspaceName}`}
              />
            }
          >
            <WorkspaceIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="max-w-44 truncate">{workspaceName}</span>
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
              value={resolvedWorkspaceId}
              onValueChange={(value) => {
                if (typeof value === "string" && value) {
                  selectWorkspace(value)
                }
              }}
            >
              {workspaces.map((item) => (
                <DropdownMenuRadioItem
                  key={item.id}
                  value={item.id}
                  closeOnClick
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
          <AppDirectoryStatus />
          {apps.map((view) => {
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
                  <MentionIcon
                    id={view.id}
                    href={view.href}
                    className="size-3.5"
                  />
                </TooltipTrigger>
                <TooltipContent side="top">
                  <span className="block max-w-56">
                    {isAttached ? `已引用 ${view.name}` : `引用 ${view.name}`} ·{" "}
                    {view.summary}
                  </span>
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </div>
    </div>
  )
}
