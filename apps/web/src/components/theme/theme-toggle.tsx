"use client"

import {
  SegmentedControl,
  SegmentedControlItem,
  type SegmentedControlController,
} from "@ui-sdk/react/segmented-control"
import { Monitor, Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

import { Button } from "@/components/ui/button"
import { useMounted } from "@/hooks/use-mounted"

const THEMES = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
] as const

/** Use UI SDK for selection while the menu keeps its compact shadcn buttons. */
export function ThemeToggle({
  controller,
}: {
  controller?: SegmentedControlController
}) {
  const { theme, setTheme } = useTheme()
  const mounted = useMounted()

  // `theme` is undefined until next-themes has read localStorage, which happens
  // after hydration. Rendering "system" until then keeps the server HTML and
  // the first client render identical; the real value lands one tick later.
  const current = mounted ? (theme ?? "system") : "system"

  return (
    <SegmentedControl
      controller={controller}
      aria-label="Theme"
      // A radio press must not also activate the surrounding menu item.
      onClick={(event) => event.stopPropagation()}
      value={current}
      onValueChange={(value) => {
        if (value !== null) setTheme(value)
      }}
      className="inline-flex items-center gap-0.5 rounded-full bg-muted/60 p-0.5"
    >
      {THEMES.map(({ value, label, Icon }) => (
        <SegmentedControlItem
          key={value}
          value={value}
          aria-label={label}
          render={<Button type="button" variant="ghost" size="icon-xs" />}
          className="rounded-full text-muted-foreground hover:text-foreground data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm"
        >
          <Icon aria-hidden="true" className="size-3.5" />
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}
