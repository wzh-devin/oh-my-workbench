import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react"
import { cn } from "cn"

type SidePanelProps = {
  ref?: Ref<HTMLElement>
  label: string
  open: boolean
  initialWidth: (available: number) => number
  minWidth: number
  minMainWidth: number
  resizeLabel?: string
  id?: string
  className?: string
  children: ReactNode
}

/** 拖动与尺寸观察只更新CSS/ARIA，避免连续重渲染聊天和文件内容。 */
export function SidePanel({
  ref,
  label,
  open,
  initialWidth,
  minWidth,
  minMainWidth,
  resizeLabel,
  id,
  className,
  children,
}: SidePanelProps) {
  const panel = useRef<HTMLElement>(null)
  // 让使用方观察外层分栏的可用宽度，拖动仍由面板自身处理。
  useImperativeHandle(ref, () => panel.current!, [])
  const handle = useRef<HTMLDivElement>(null)
  const requested = useRef<number | null>(null)
  const bounds = useRef({ width: minWidth, maximum: minWidth })
  const [resizing, setResizing] = useState(false)
  const drag = useRef<{
    pointerId: number
    startX: number
    startWidth: number
    next: number
  } | null>(null)
  const writeWidth = (value: number) => {
    const next = Math.max(minWidth, Math.min(bounds.current.maximum, value))
    bounds.current.width = next
    panel.current?.style.setProperty("--side-panel-width", `${next}px`)
    handle.current?.setAttribute("aria-valuenow", `${Math.round(next)}`)
    handle.current?.setAttribute(
      "aria-valuemax",
      `${Math.round(bounds.current.maximum)}`
    )
    return next
  }
  useLayoutEffect(() => {
    const element = panel.current
    const container = element?.parentElement
    if (!element || !container) return
    const update = () => {
      const available = container.getBoundingClientRect().width
      const maximum = Math.max(minWidth, available - minMainWidth)
      const next = Math.max(
        minWidth,
        Math.min(maximum, requested.current ?? initialWidth(available))
      )
      bounds.current = { width: next, maximum }
      element.style.setProperty("--side-panel-width", `${next}px`)
      handle.current?.setAttribute("aria-valuenow", `${Math.round(next)}`)
      handle.current?.setAttribute("aria-valuemax", `${Math.round(maximum)}`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(container)
    return () => observer.disconnect()
  }, [initialWidth, minWidth, minMainWidth])
  useLayoutEffect(() => {
    if (!open) return
    handle.current?.setAttribute(
      "aria-valuenow",
      `${Math.round(bounds.current.width)}`
    )
    handle.current?.setAttribute(
      "aria-valuemax",
      `${Math.round(bounds.current.maximum)}`
    )
  }, [open])
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    requested.current = drag.current.next
    drag.current = null
    setResizing(false)
  }
  return (
    <aside
      ref={panel}
      id={id}
      aria-label={label}
      aria-hidden={!open}
      inert={!open}
      className={cn(
        "relative flex min-h-0 w-(--side-panel-width) shrink-0",
        // 侧栏占位随聊天一起过渡；使用平衡的抽屉曲线避免宽面板瞬间弹出。
        !resizing &&
          "transition-[width,visibility] duration-[420ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
        !open && "invisible w-0",
        className
      )}
    >
      {open && resizeLabel && (
        <div
          ref={handle}
          role="separator"
          tabIndex={0}
          aria-label={resizeLabel}
          title={resizeLabel}
          aria-orientation="vertical"
          aria-valuemin={minWidth}
          className="absolute inset-y-0 -left-1 z-40 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:transition-colors hover:after:bg-ring focus-visible:after:bg-ring"
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current || !panel.current) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            const width = panel.current.getBoundingClientRect().width
            writeWidth(width)
            drag.current = {
              pointerId: event.pointerId,
              startX: event.clientX,
              startWidth: width,
              next: width,
            }
            setResizing(true)
          }}
          onPointerMove={(event) => {
            const held = drag.current
            if (!held || held.pointerId !== event.pointerId) return
            held.next = writeWidth(
              held.startWidth + held.startX - event.clientX
            )
          }}
          onPointerUp={finish}
          onPointerCancel={finish}
          onLostPointerCapture={finish}
          onKeyDown={(event) => {
            const next = {
              ArrowLeft: bounds.current.width + 16,
              ArrowRight: bounds.current.width - 16,
              Home: minWidth,
              End: bounds.current.maximum,
            }[event.key]
            if (next === undefined) return
            event.preventDefault()
            requested.current = writeWidth(next)
          }}
        />
      )}
      <div
        className={cn(
          "flex min-h-0 w-(--side-panel-width) shrink-0 flex-col overflow-hidden",
          !resizing &&
            "transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
          open ? "translate-x-0 opacity-100" : "translate-x-4 opacity-0"
        )}
      >
        {children}
      </div>
    </aside>
  )
}
