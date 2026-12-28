"use client"

import type { ReactNode, Ref } from "react"
import { cn } from "cn"
import { AnimatePresence, motion, useIsPresent } from "motion/react"

type PanelProps = {
  children: ReactNode
  className?: string
}

/** 退出中的旧视图仅保留画面，禁止抢占新视图的点击和键盘焦点。 */
function ViewPanel({ children, className }: PanelProps) {
  const present = useIsPresent()
  return (
    <motion.div
      inert={!present}
      aria-hidden={!present}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        "col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col motion-reduce:transform-none!",
        className
      )}
    >
      {children}
    </motion.div>
  )
}

/** 新旧布局在同一格交叉淡化，切换时立即挂载新内容，不等待退出动画。 */
export function ViewModeTransition({
  value,
  ref,
  ...panel
}: PanelProps & {
  value: string
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <div
      ref={ref}
      className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1 overflow-clip"
    >
      <AnimatePresence initial={false}>
        <ViewPanel key={value} {...panel} />
      </AnimatePresence>
    </div>
  )
}
