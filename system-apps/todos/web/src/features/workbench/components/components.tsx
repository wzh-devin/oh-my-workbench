import { useId, type ReactNode } from "react"
import { InboxIcon, ListTreeIcon, type LucideIcon } from "lucide-react"

import type { InnerNavSection } from "@/components/app-shell/data"
import { InnerSidebarNav } from "@/components/app-shell/inner-sidebar-nav"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Sidebar, SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { TodoState } from "@/features/todos/components/todo-state"

/** 展示清单和智能视图，侧栏标题与主操作栏等高。 */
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
    <Sidebar>
      <h2 className="flex h-(--header-height) shrink-0 items-center border-b px-3 text-sm font-medium text-foreground">
        {title}
      </h2>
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
    </Sidebar>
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

/** 顶栏承载当前视图和操作，窄屏保留可读的标题并优先展示操作。 */
export function WorkbenchScreen({
  title,
  actions,
  children,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
}) {
  const titleId = useId()
  const { isMobile, toggleSidebar } = useSidebar()
  return (
    <section
      aria-labelledby={titleId}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-2 border-b px-3">
        {isMobile ? (
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label="切换待办清单"
            onClick={toggleSidebar}
          >
            <ListTreeIcon aria-hidden="true" />
          </Button>
        ) : (
          <SidebarTrigger type="button" aria-label="切换待办清单" />
        )}
        <h1
          id={titleId}
          className="min-w-0 flex-1 truncate text-sm font-medium tracking-tight"
        >
          <span title={title}>{title}</span>
        </h1>
        {actions}
      </header>
      <TodoState>{children}</TodoState>
    </section>
  )
}

export function Choice({
  value,
  onChange,
  options,
  label,
  disabled = false,
}: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  label: string
  disabled?: boolean
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next)
      }}
      items={options}
      disabled={disabled}
    >
      <SelectTrigger size="default" aria-label={label} className="w-full">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
