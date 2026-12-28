"use client"

import { useLayoutEffect, useRef } from "react"

/** 淡入已就绪的新视图，保留内容实例、焦点与滚动位置。传入 null 时由视图自行过渡。 */
export function useViewMotion<T extends HTMLElement = HTMLDivElement>(
  viewKey: string | null,
  pending = false
) {
  const surface = useRef<T>(null)
  const previous = useRef(viewKey)

  useLayoutEffect(() => {
    // 仅在目标数据就绪时消费切换，避免动画在骨架屏上播完，或同页刷新时重播。
    if (pending || previous.current === viewKey) return
    previous.current = viewKey
    if (
      !surface.current ||
      viewKey === null ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return

    const animation = surface.current.animate(
      [{ opacity: 0.2 }, { opacity: 1 }],
      { duration: 200, easing: "cubic-bezier(0.22,1,0.36,1)" }
    )
    return () => animation.cancel()
  }, [viewKey, pending])

  return surface
}
