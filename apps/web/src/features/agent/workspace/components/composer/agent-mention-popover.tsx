import { Fragment, useLayoutEffect, useRef, useState } from "react"
import { Popover } from "@base-ui/react/popover"
import {
  AtSignIcon,
  CheckIcon,
  CornerDownLeftIcon,
  LinkIcon,
  UploadIcon,
} from "lucide-react"
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
} from "motion/react"
import pickerStyles from "@/components/arc/model-picker/model-picker.module.css"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { AppIcon } from "@/features/subapps/components/app-icon"
import { useMarket } from "@/features/subapps/model/market"
import { cn } from "@/lib/utils"
import {
  MENTION_KIND,
  mentionKind,
  type MentionKind,
  type WorkbenchApp,
} from "../../api/chat-api"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import { type AgentReference } from "../../model/agent-state"
import { MENTION_KIND_ICONS } from "../../model/composer-options"
import styles from "../../styles/agent-composer.module.css"

const HIGHLIGHT_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const

export type MentionCandidate = WorkbenchApp

const MENTION_GROUPS: Record<MentionKind, { label: string; order: number }> = {
  [MENTION_KIND.APP]: { label: "应用", order: 0 },
  [MENTION_KIND.SKILL]: { label: "技能", order: 1 },
  [MENTION_KIND.MCP]: { label: "MCP", order: 2 },
}

/** 引用按安装编号使用当前清单图标，历史链接仍可显示通用图标。 */
export function MentionIcon({
  id,
  href,
  className,
}: {
  id?: string
  href: string
  className: string
}) {
  const { entries } = useMarket()
  const kind = id ? mentionKind(id) : MENTION_KIND.APP
  if (kind !== MENTION_KIND.APP) {
    const Icon = MENTION_KIND_ICONS[kind]
    return <Icon aria-hidden="true" className={className} />
  }
  const app = entries.find(
    (entry) => entry.installation && href === `/apps/${entry.installation}`
  )
  return app ? (
    <AppIcon app={app} className={className} />
  ) : (
    <LinkIcon aria-hidden="true" className={className} />
  )
}

/** 快捷入口与 @ 选择共用目录加载、重试和空态。 */
export function AppDirectoryStatus() {
  const { apps, appsLoading, appsError, retryApps } = useAgentWorkspace()
  if (appsLoading)
    return (
      <Skeleton role="status" aria-label="正在加载应用" className="size-4" />
    )
  if (appsError || apps.length === 0)
    return (
      <Button type="button" size="xs" variant="ghost" onClick={retryApps}>
        {appsError ? "加载失败，重试" : "暂无应用，刷新"}
      </Button>
    )
  return null
}

/** 过滤 @ 候选并按应用、技能、MCP 分组排序；键盘索引与弹层渲染共用这一顺序。 */
export function filterMentionPages(
  query: string,
  apps: WorkbenchApp[]
): MentionCandidate[] {
  const keyword = query.trim().toLocaleLowerCase()
  const matched = keyword
    ? apps.filter(
        (page) =>
          page.name.toLocaleLowerCase().includes(keyword) ||
          page.href.toLocaleLowerCase().includes(keyword) ||
          page.id.includes(keyword) ||
          page.keywords.toLocaleLowerCase().includes(keyword)
      )
    : apps
  // sort 是稳定的，组内保持服务端给出的顺序。
  return [...matched].sort(
    (a, b) =>
      MENTION_GROUPS[mentionKind(a.id)].order -
      MENTION_GROUPS[mentionKind(b.id)].order
  )
}

/** 点击 @ 按钮或输入 @ 时打开的引用选择浮层，对齐 Arc 菜单视觉并提供单滑块高亮与键盘联动。 */
export function AgentMentionPopover({
  open,
  onOpenChange,
  query,
  activeIndex,
  onActiveIndexChange,
  references,
  disabled,
  onSelectPage,
  onUploadFile,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  query: string
  activeIndex: number
  onActiveIndexChange?: (index: number) => void
  references: AgentReference[]
  disabled: boolean
  onSelectPage: (page: MentionCandidate) => void
  onUploadFile: () => void
}) {
  const { apps, mentionApps } = useAgentWorkspace()
  const reduced = Boolean(useReducedMotion())
  const listRef = useRef<HTMLDivElement>(null)
  const hasMeasuredRef = useRef(false)
  const highlightY = useMotionValue(0)
  const highlightHeight = useMotionValue(0)
  const highlightOpacity = useMotionValue(0)
  const selectionEpoch = `${open ? 1 : 0}:${query}:${activeIndex}`
  const [uploadHoverEpoch, setUploadHoverEpoch] = useState<string | null>(null)
  const uploadHovered = uploadHoverEpoch === selectionEpoch
  const candidates = filterMentionPages(query, mentionApps)
  const attachedHrefs = new Set(
    references
      .filter(
        (item): item is Extract<AgentReference, { kind: "page" }> =>
          item.kind === "page"
      )
      .map((item) => item.href)
  )

  const activeCandidateHref =
    candidates[activeIndex]?.href ?? candidates[0]?.href ?? null
  const highlightedKey = uploadHovered ? "upload" : activeCandidateHref

  // 按目标行在列表内的布局坐标驱动单一滑块，避免 Popover 开合缩放干扰 layoutId 测量
  useLayoutEffect(() => {
    if (!open) {
      hasMeasuredRef.current = false
      highlightOpacity.set(0)
      return
    }
    const container = listRef.current
    if (!container) return
    const activeEl = container.querySelector<HTMLElement>(
      '[data-mention-highlighted="true"]'
    )
    if (!activeEl) {
      highlightOpacity.set(0)
      return
    }
    const top = activeEl.offsetTop
    const height = activeEl.offsetHeight
    if (!hasMeasuredRef.current || reduced) {
      highlightY.set(top)
      highlightHeight.set(height)
      highlightOpacity.set(1)
      hasMeasuredRef.current = true
      return
    }
    const yAnim = animate(highlightY, top, HIGHLIGHT_SPRING)
    const hAnim = animate(highlightHeight, height, HIGHLIGHT_SPRING)
    const oAnim = animate(highlightOpacity, 1, { duration: 0.1 })
    return () => {
      yAnim.stop()
      hAnim.stop()
      oAnim.stop()
    }
  }, [
    open,
    highlightedKey,
    candidates.length,
    reduced,
    highlightY,
    highlightHeight,
    highlightOpacity,
  ])

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setUploadHoverEpoch(null)
        onOpenChange(nextOpen)
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Popover.Trigger
              render={
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label="引用视图或文件"
                />
              }
            />
          }
        >
          <AtSignIcon aria-hidden="true" className="size-4" />
        </TooltipTrigger>
        <TooltipContent side="top">引用视图或文件 (@)</TooltipContent>
      </Tooltip>

      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className={pickerStyles.positioner}
        >
          <Popover.Popup
            initialFocus={false}
            finalFocus={false}
            className={pickerStyles.menu}
            style={{ width: 280, maxWidth: "min(280px, calc(100vw - 24px))" }}
            onMouseLeave={() => setUploadHoverEpoch(null)}
          >
            <div className="flex items-center justify-between gap-2 px-2.5 pt-2 pb-1">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={query ? "filtered" : "all"}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={
                    reduced
                      ? { opacity: 0, transition: { duration: 0 } }
                      : {
                          opacity: 0,
                          y: -3,
                          transition: { duration: 0.1, ease: REVEAL_EASE },
                        }
                  }
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { duration: 0.2, ease: REVEAL_EASE }
                  }
                  className="truncate text-xs font-medium text-muted-foreground"
                >
                  {query ? (
                    <>
                      匹配 <span className="text-foreground">@{query}</span>
                    </>
                  ) : (
                    "引用应用、技能或 MCP"
                  )}
                </motion.span>
              </AnimatePresence>
              <span
                aria-hidden="true"
                className="hidden shrink-0 text-xs text-muted-foreground/70 sm:inline"
              >
                ↑↓ ↵
              </span>
            </div>

            <div ref={listRef} className={pickerStyles.list}>
              <motion.span
                aria-hidden="true"
                className={pickerStyles.highlight}
                style={{
                  y: highlightY,
                  height: highlightHeight,
                  opacity: highlightOpacity,
                }}
              />
              <div
                role="listbox"
                aria-label="可引用视图"
                className="flex flex-col"
              >
                {!apps.length ? (
                  <div className="px-2 py-1.5">
                    <AppDirectoryStatus />
                  </div>
                ) : candidates.length > 0 ? (
                  candidates.map((page, index) => {
                    const kind = mentionKind(page.id)
                    const attached = attachedHrefs.has(page.href)
                    const highlighted = highlightedKey === page.href
                    // 候选已按类型排序，类型变化处即新分组的起点。
                    const groupStart =
                      index === 0 ||
                      mentionKind(candidates[index - 1].id) !== kind
                    return (
                      <Fragment key={page.href}>
                        {groupStart && (
                          <div
                            role="presentation"
                            className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground"
                          >
                            {MENTION_GROUPS[kind].label}
                          </div>
                        )}
                        <button
                          type="button"
                          role="option"
                          aria-selected={highlighted}
                          data-mention-highlighted={highlighted || undefined}
                          disabled={disabled && !attached}
                          onMouseDown={(event) => event.preventDefault()}
                          onPointerMove={() => {
                            if (uploadHovered) setUploadHoverEpoch(null)
                            if (activeIndex !== index)
                              onActiveIndexChange?.(index)
                          }}
                          onClick={() => onSelectPage(page)}
                          className={cn(
                            pickerStyles.item,
                            "w-full border-0 bg-transparent text-left disabled:pointer-events-none disabled:opacity-45"
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              "relative z-10 flex size-7 shrink-0 items-center justify-center rounded-md border border-border/70 bg-background/80 transition-colors",
                              highlighted || attached
                                ? "text-foreground"
                                : "text-muted-foreground"
                            )}
                          >
                            <MentionIcon
                              id={page.id}
                              href={page.href}
                              className="size-3.5"
                            />
                          </span>
                          <span className="relative z-10 flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate text-xs leading-snug font-medium text-foreground">
                              {page.name}
                            </span>
                            <span className="truncate text-xs leading-snug text-muted-foreground">
                              {page.summary}
                            </span>
                          </span>
                          {attached ? (
                            <CheckIcon
                              aria-hidden="true"
                              className="relative z-10 size-3.5 shrink-0 text-foreground"
                            />
                          ) : (
                            <CornerDownLeftIcon
                              aria-hidden="true"
                              className={cn(
                                "relative z-10 size-3 shrink-0 text-muted-foreground/70 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                                highlighted ? "opacity-100" : "opacity-0"
                              )}
                            />
                          )}
                        </button>
                      </Fragment>
                    )
                  })
                ) : (
                  <p className={pickerStyles.emptySearch}>
                    未找到匹配“@{query}”的应用、技能或 MCP
                  </p>
                )}
              </div>

              <div className={pickerStyles.separator} role="separator" />

              <button
                type="button"
                disabled={disabled}
                data-mention-highlighted={
                  highlightedKey === "upload" || undefined
                }
                onMouseDown={(event) => event.preventDefault()}
                onPointerMove={() => {
                  if (!uploadHovered) setUploadHoverEpoch(selectionEpoch)
                }}
                onClick={() => {
                  onOpenChange(false)
                  onUploadFile()
                }}
                className={cn(
                  pickerStyles.row,
                  "w-full border-0 bg-transparent text-left disabled:pointer-events-none disabled:opacity-45"
                )}
              >
                <UploadIcon
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className={cn(
                    "relative z-10 size-3.5 shrink-0 transition-colors",
                    highlightedKey === "upload"
                      ? "text-foreground"
                      : "text-muted-foreground"
                  )}
                />
                <span className="relative z-10 min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                  上传本地文件…
                </span>
              </button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
