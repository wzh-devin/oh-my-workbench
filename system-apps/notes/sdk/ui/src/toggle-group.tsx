"use client"

import * as React from "react"
import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group"
import { type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { toggleVariants } from "./toggle"

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    spacing?: number
    orientation?: "horizontal" | "vertical"
  }
>({
  size: "default",
  variant: "default",
  spacing: 2,
  orientation: "horizontal",
})

/** 提供可控的单选或多选按钮组，零间距时采用分段样式。 */
function ToggleGroup<Value extends string = string>({
  className,
  variant,
  size,
  spacing = 2,
  orientation = "horizontal",
  children,
  ...props
}: ToggleGroupPrimitive.Props<Value> &
  VariantProps<typeof toggleVariants> & {
    spacing?: number
    orientation?: "horizontal" | "vertical"
  }) {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      data-orientation={orientation}
      style={{ "--gap": spacing } as React.CSSProperties}
      className={cn(
        "group/toggle-group flex w-fit flex-row items-center rounded-lg data-vertical:flex-col data-vertical:items-stretch",
        spacing === 0
          ? "gap-0.5 bg-muted p-0.5"
          : "gap-[--spacing(var(--gap))] data-[size=sm]:rounded-[min(var(--radius-md),10px)]",
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider
        value={{ variant, size, spacing, orientation }}
      >
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive>
  )
}

/** 继承按钮组的尺寸、样式与选中状态。 */
function ToggleGroupItem({
  className,
  children,
  variant = "default",
  size = "default",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)
  const resolvedVariant = context.variant || variant
  const resolvedSize = context.size || size
  const segmented = context.spacing === 0

  return (
    <TogglePrimitive
      data-slot="toggle-group-item"
      data-variant={resolvedVariant}
      data-size={resolvedSize}
      data-spacing={context.spacing}
      className={cn(
        segmented
          ? cn(
              "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border-0 bg-transparent font-normal whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-transparent hover:text-foreground focus:z-10 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-2xs aria-pressed:ring-1 aria-pressed:ring-border/50 data-pressed:bg-background data-pressed:font-medium data-pressed:text-foreground data-pressed:shadow-2xs data-pressed:ring-1 data-pressed:ring-border/50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
              resolvedSize === "sm"
                ? "h-6 min-w-6 px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5"
                : resolvedSize === "lg"
                  ? "h-8 min-w-8 px-3 text-sm [&_svg:not([class*='size-'])]:size-4"
                  : "h-7 min-w-7 px-3 text-sm [&_svg:not([class*='size-'])]:size-4"
            )
          : cn(
              "shrink-0 focus:z-10 focus-visible:z-10",
              toggleVariants({
                variant: resolvedVariant,
                size: resolvedSize,
              })
            ),
        className
      )}
      {...props}
    >
      {children}
    </TogglePrimitive>
  )
}

export { ToggleGroup, ToggleGroupItem }
