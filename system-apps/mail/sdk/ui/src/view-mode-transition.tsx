"use client"

import type { ReactNode, Ref } from "react"
import { AnimatePresence, motion } from "motion/react"

/** 仅在布局改变时先退出再进入，导航淡入可通过 ref 单独作用于当前内容。 */
export function ViewModeTransition({
  value,
  children,
  ref,
}: {
  value: string
  children: ReactNode
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {/* MotionConfig 会立即应用位移终点，减少动态效果时还需覆盖首尾帧的内联变换。 */}
      <motion.div
        key={value}
        ref={ref}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
        className="flex min-h-0 min-w-0 flex-1 flex-col motion-reduce:transform-none!"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}
