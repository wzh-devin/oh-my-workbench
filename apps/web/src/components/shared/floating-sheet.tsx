import type { ComponentProps } from "react"
import { cn } from "cn"

import { Sheet, SheetContent } from "@/components/ui/sheet"

const FLOATING_SHEET_SHELL =
  "flex-col gap-0 overflow-hidden rounded-xl border p-0 outline-none data-[side=right]:inset-y-4 data-[side=right]:right-4 data-[side=right]:h-[calc(100svh-2rem)] data-[side=right]:w-[min(var(--sheet-width),calc(100vw-2rem))] data-[side=right]:sm:max-w-none motion-reduce:data-ending-style:translate-x-0 motion-reduce:data-starting-style:translate-x-0"

export type FloatingSheetProps = Omit<
  ComponentProps<typeof SheetContent>,
  "side" | "showCloseButton"
> & {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** 统一右侧悬浮抽屉容器，宽度由全局 `--sheet-width` 控制，头尾固定、主体滚动。 */
export function FloatingSheet({
  open,
  onOpenChange,
  className,
  children,
  ...contentProps
}: FloatingSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className={cn(FLOATING_SHEET_SHELL, className)}
        {...contentProps}
      >
        {children}
      </SheetContent>
    </Sheet>
  )
}

/** 固定在悬浮抽屉底部的操作栏，与正文内边距对齐。 */
export function FloatingSheetFooter({
  className,
  ...props
}: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-2 border-t bg-muted px-5 py-3",
        className
      )}
      {...props}
    />
  )
}
