import {
  createContext,
  useContext,
  useId,
  type ComponentProps,
  type ReactNode,
} from "react"
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { cn } from "cn"
import { motion } from "motion/react"

const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

type SegmentedSwitchContextValue = {
  value: string | null | undefined
  pillId: string
  size: "sm" | "default"
}

const SegmentedSwitchContext = createContext<SegmentedSwitchContextValue>({
  value: undefined,
  pillId: "segmented-switch-pill",
  size: "sm",
})

export type SegmentedSwitchProps<T extends string = string> = Omit<
  ComponentProps<typeof SegmentedControl>,
  "value" | "defaultValue" | "onValueChange"
> & {
  value?: T | null
  defaultValue?: T | null
  onValueChange?: (value: T | null) => void
  size?: "sm" | "default"
}

/** 平台统一的分段切换容器，基于 UI SDK SegmentedControl 与弹性滑动胶囊指示器。 */
export function SegmentedSwitch<T extends string = string>({
  className,
  value,
  defaultValue,
  onValueChange,
  size = "sm",
  children,
  ...props
}: SegmentedSwitchProps<T>) {
  const pillId = useId()

  return (
    <SegmentedSwitchContext.Provider value={{ value, pillId, size }}>
      <SegmentedControl
        data-slot="segmented-switch"
        data-size={size}
        value={value}
        defaultValue={defaultValue}
        onValueChange={(next) => onValueChange?.(next as T | null)}
        className={cn(
          "inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5",
          className
        )}
        {...props}
      >
        {children}
      </SegmentedControl>
    </SegmentedSwitchContext.Provider>
  )
}

export type SegmentedSwitchItemProps = Omit<
  ComponentProps<typeof SegmentedControlItem>,
  "children"
> & {
  children?: ReactNode
}

/** 分段切换单项，自动绑定同组滑动胶囊并保留键盘方向键与焦点环。 */
export function SegmentedSwitchItem({
  className,
  value,
  children,
  ...props
}: SegmentedSwitchItemProps) {
  const { value: current, pillId, size } = useContext(SegmentedSwitchContext)
  const active = current === value

  return (
    <SegmentedControlItem
      data-slot="segmented-switch-item"
      value={value}
      type="button"
      className={cn(
        "relative inline-flex items-center justify-center gap-1.5 rounded-md whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm",
        active
          ? "font-medium text-foreground"
          : "text-muted-foreground hover:text-foreground",
        className
      )}
      {...props}
    >
      {active && (
        <motion.span
          layoutId={pillId}
          transition={PILL_SPRING}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-2xs ring-1 ring-border/50"
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-1.5">
        {children}
      </span>
    </SegmentedControlItem>
  )
}
