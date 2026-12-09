"use client"

import { cn } from "cn"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useInnerSidebar } from "./inner-sidebar"

/** 共用侧栏开关保持原命中区域，默认手柄弱化，悬停和键盘焦点时显现。 */
export function InnerSidebarRailToggle({ absent }: { absent?: boolean }) {
  const { isOpen, toggle } = useInnerSidebar()
  if (absent) return null
  const label = isOpen ? "收起侧栏" : "展开侧栏"
  // 位置跟随公共侧栏宽度，沿用 motion.md 的侧栏 200ms 位移例外。
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-inner-sidebar-rail-toggle
            aria-label={label}
            onClick={toggle}
            className="group/rail fixed top-1/2 z-30 hidden h-12 w-7 -translate-y-1/2 cursor-pointer items-center pl-2 transition-[left] duration-200 ease-linear outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 motion-reduce:transition-none lg:flex"
            style={{
              left: isOpen
                ? "calc(var(--sidebar-width-inner) + var(--sidebar-width))"
                : "var(--sidebar-width)",
            }}
          />
        }
      >
        <span className="flex flex-col items-center opacity-20 transition-opacity group-hover/rail:opacity-70 group-focus-visible/rail:opacity-100">
          {[true, false].map((top) => (
            <span
              key={String(top)}
              aria-hidden="true"
              className={cn(
                "block h-2 w-0.5 bg-foreground transition-transform duration-100 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                top ? "origin-bottom" : "origin-top",
                top === isOpen
                  ? "group-hover/rail:rotate-40"
                  : "group-hover/rail:-rotate-40"
              )}
            />
          ))}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}
