import { AtSignIcon, CheckIcon, LinkIcon, UploadIcon } from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { AGENT_PAGES, type AgentReference } from "../../model/agent-state"
import { AGENT_PAGE_ICONS } from "../../model/composer-options"
import styles from "../../styles/agent-composer.module.css"

export type MentionCandidate = {
  id: string
  name: string
  href: string
}

export const MENTION_PAGES: MentionCandidate[] = Object.entries(AGENT_PAGES).map(
  ([key, page]) => ({
    id: key,
    name: page.name,
    href: page.href,
  })
)

/** 过滤可被 @ 引用的工作台页面候选列表。 */
export function filterMentionPages(query: string): MentionCandidate[] {
  const keyword = query.trim().toLocaleLowerCase()
  if (!keyword) return MENTION_PAGES
  return MENTION_PAGES.filter(
    (page) =>
      page.name.toLocaleLowerCase().includes(keyword) ||
      page.href.toLocaleLowerCase().includes(keyword) ||
      page.id.includes(keyword)
  )
}

/** 点击 @ 按钮或输入 @ 时打开的引用选择浮层，支持引用工作台页面或直接上传文件。 */
export function AgentMentionPopover({
  open,
  onOpenChange,
  query,
  activeIndex,
  references,
  disabled,
  onSelectPage,
  onUploadFile,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  query: string
  activeIndex: number
  references: AgentReference[]
  disabled: boolean
  onSelectPage: (page: MentionCandidate) => void
  onUploadFile: () => void
}) {
  const candidates = filterMentionPages(query)
  const attachedHrefs = new Set(
    references
      .filter(
        (item): item is Extract<AgentReference, { kind: "page" }> =>
          item.kind === "page"
      )
      .map((item) => item.href)
  )

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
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
      <PopoverContent side="top" align="start" sideOffset={8} className="w-60 gap-1 p-1.5">
        <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
          {query ? `引用匹配“@${query}”` : "引用工作台视图"}
        </div>
        <div
          role="listbox"
          aria-label="可引用视图"
          className="flex flex-col gap-0.5"
        >
          {candidates.length > 0 ? (
            candidates.map((page, index) => {
              const PageIcon = AGENT_PAGE_ICONS[page.href] ?? LinkIcon
              const attached = attachedHrefs.has(page.href)
              const highlighted = index === activeIndex
              return (
                <button
                  key={page.href}
                  type="button"
                  role="option"
                  aria-selected={highlighted}
                  disabled={disabled && !attached}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onSelectPage(page)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                    "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground",
                    "disabled:pointer-events-none disabled:opacity-50",
                    highlighted && "bg-accent text-accent-foreground"
                  )}
                >
                  <PageIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate">{page.name}</span>
                  {attached && (
                    <CheckIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  )}
                </button>
              )
            })
          ) : (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              无匹配视图
            </p>
          )}
        </div>
        <Separator className="my-0.5" />
        <button
          type="button"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onOpenChange(false)
            onUploadFile()
          }}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
        >
          <UploadIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">上传本地文件…</span>
        </button>
      </PopoverContent>
    </Popover>
  )
}
