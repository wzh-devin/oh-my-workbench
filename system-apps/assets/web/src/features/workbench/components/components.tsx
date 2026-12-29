import { type ReactNode } from "react"
import { InboxIcon, type LucideIcon } from "lucide-react"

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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
      <div className="shrink-0 border-b border-border p-3">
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

/** 顶栏承载当前位置和操作，内容区将剩余高度交给列表滚动。 */
export function WorkbenchScreen({
  title,
  navigation,
  actions,
  children,
}: {
  title: ReactNode
  navigation?: ReactNode
  actions: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label="资产" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger type="button" aria-label="切换资产侧栏" />
        {navigation}
        <h1
          className="min-w-0 flex-1 truncate text-sm font-medium tracking-tight"
          title={typeof title === "string" ? title : undefined}
        >
          {title}
        </h1>
        {actions}
      </header>
      {children}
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
