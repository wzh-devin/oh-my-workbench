import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** macOS 设置风格分组：外置轻量分组标题 + 白色圆角分组容器。 */
export function SettingsSection({
  id,
  title,
  action,
  className,
  children,
}: {
  id?: string
  title: string
  icon?: ReactNode
  action?: ReactNode
  highlighted?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-label={title}
      className={cn("flex min-w-0 flex-col gap-2", className)}
    >
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
        {action && <div className="flex items-center gap-1.5">{action}</div>}
      </div>
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-border/75">
        {children}
      </div>
    </section>
  )
}
