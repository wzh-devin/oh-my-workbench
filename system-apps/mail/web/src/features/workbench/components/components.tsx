import { RECORD_SELECTION_WIDTH } from "@workbench/ui/use-record-selection"
import { useId, type ReactNode, type Ref } from "react"
import { InboxIcon, type LucideIcon } from "lucide-react"

import { useCallback, useState } from "react"
import { SearchIcon, XIcon } from "lucide-react"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupButton,
} from "@/components/ui/input-group"
import type { InnerNavSection } from "@/components/app-shell/data"
import { InnerPanel } from "@/components/app-shell/inner-panel"
import { InnerSidebarNav } from "@/components/app-shell/inner-sidebar-nav"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { type ConnectionStatus } from "../model/model"

/** 将分类数据放入现有 AppShell 导航，复用编辑器侧栏的分组与选中样式。 */
export function WorkbenchNavigation({
  title,
  sections,
  activeItem,
  onItemChange,
}: {
  title: string
  sections: InnerNavSection[]
  activeItem: string
  onItemChange: (id: string) => void
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <InnerPanel>
      <div className="flex h-(--header-height) shrink-0 items-center border-b px-3">
        <h2 className="text-sm font-medium text-foreground">{title}</h2>
      </div>
      <div className="max-h-full min-h-0 grow">
        <ScrollArea className="scroll-fade-y h-full grow">
          <InnerSidebarNav
            sections={sections}
            activeItem={activeItem}
            onItemChange={(id) => {
              onItemChange(id)
              if (isMobile) setOpenMobile(false)
            }}
          />
        </ScrollArea>
      </div>
    </InnerPanel>
  )
}

export function StatusBadge({ status }: { status: ConnectionStatus }) {
  return (
    <Badge
      variant={
        status === "connected"
          ? "success-light"
          : status === "error"
            ? "destructive-light"
            : "secondary"
      }
    >
      {status === "connected" ? "正常" : status === "error" ? "异常" : "已暂停"}
    </Badge>
  )
}

/** 空态按内容区域居中；仅在需要恢复或没有常驻入口时展示操作。 */
export function EmptyState({
  title,
  action,
  onAction,
  icon: Icon = InboxIcon,
}: {
  title: string
  action?: string
  onAction?: () => void
  icon?: LucideIcon
}) {
  return (
    <Empty role="status" className="text-foreground">
      <EmptyHeader>
        <EmptyMedia>
          <Icon
            aria-hidden="true"
            strokeWidth={1.5}
            className="size-10 text-muted-foreground"
          />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
      </EmptyHeader>
      {action && onAction && (
        <EmptyContent>
          <Button type="button" onClick={onAction}>
            {action}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  )
}

/** 根据内容区域宽度折叠邮件的辅助列，响应侧栏开关。 */
export function useCompactTable() {
  const [compact, setCompact] = useState(false)
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) =>
      setCompact(entry.contentRect.width < 920 + RECORD_SELECTION_WIDTH)
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { compact, measure }
}

type SearchProps = {
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
}

/** 收件箱和邮箱账号复用同一搜索输入及清空操作。 */
export function ListSearch({
  label,
  placeholder,
  value,
  onChange,
  className,
}: SearchProps & { className?: string }) {
  return (
    <InputGroup className={className}>
      <InputGroupInput
        aria-label={label}
        placeholder={placeholder}
        maxLength={200}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <InputGroupAddon>
        <SearchIcon aria-hidden="true" />
      </InputGroupAddon>
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-xs"
            aria-label="清空搜索"
            onClick={() => onChange("")}
          >
            <XIcon aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

/** 邮件列表按当前可用宽度布置搜索、筛选与批量操作。 */
export function TableToolbar({
  measure,
  children,
  ...search
}: SearchProps & {
  measure: (element: HTMLDivElement | null) => void
  children?: ReactNode
}) {
  return (
    <div
      ref={measure}
      className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3 pb-1"
    >
      <ListSearch {...search} className="mr-auto sm:max-w-72" />
      {children}
    </div>
  )
}

/** 顶栏展示当前邮箱或管理页面，列表占满剩余空间。 */
export function WorkbenchScreen({
  contentRef,
  title,
  actions,
  children,
}: {
  contentRef: Ref<HTMLDivElement>
  title: string
  actions?: ReactNode
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger aria-label="切换侧栏" />
        <h1
          id={titleId}
          title={title}
          className="min-w-0 flex-1 truncate text-sm font-medium"
        >
          {title}
        </h1>
        {actions}
      </header>
      <div ref={contentRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </div>
    </section>
  )
}
