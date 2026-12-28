import {
  SegmentedControl,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { motion } from "motion/react"
import { useTheme } from "next-themes"
import { useMounted } from "@/hooks/use-mounted"
import { cn } from "@/lib/utils"
import { SettingsSection } from "./sections/settings-section"

const THEME_OPTIONS = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
] as const

const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 极简 macOS 桌面缩略图：柔和单色层次，无花哨装饰。 */
function ThemePreview({ theme }: { theme: "light" | "dark" | "system" }) {
  return (
    <div
      aria-hidden="true"
      className="flex aspect-[16/10] w-full overflow-hidden rounded-lg border border-border/80"
    >
      <div
        className={cn(
          "flex w-[30%] flex-col gap-1.5 border-r border-current/10 p-2",
          theme === "dark"
            ? "bg-neutral-900 text-neutral-400"
            : "bg-neutral-100 text-neutral-500"
        )}
      >
        <span className="h-1.5 w-2/3 rounded-full bg-current opacity-35" />
        <span className="mt-0.5 h-1.5 w-full rounded-full bg-current opacity-20" />
        <span className="h-1.5 w-4/5 rounded-full bg-current opacity-15" />
      </div>
      <div
        className={cn(
          "flex flex-1 flex-col gap-2 p-2.5",
          theme === "light"
            ? "bg-white text-neutral-800"
            : "bg-neutral-950 text-neutral-200"
        )}
      >
        <span className="h-2 w-1/2 rounded-full bg-current opacity-55" />
        <div className="flex flex-1 flex-col gap-1.5 pt-0.5">
          <span className="h-1.5 w-full rounded-full bg-current opacity-15" />
          <span className="h-1.5 w-3/4 rounded-full bg-current opacity-10" />
        </div>
      </div>
    </div>
  )
}

/** 切换工作台外观，内嵌应用跟随工作台配色。 */
export function GeneralSettings() {
  const { theme, setTheme } = useTheme()
  const mounted = useMounted()
  const currentTheme = mounted ? (theme ?? "system") : "system"

  return (
    <SettingsSection title="外观">
      <div className="border-b border-border/60 p-4">
        <SegmentedControl
          value={currentTheme}
          onValueChange={(value) => {
            if (value !== null) setTheme(value)
          }}
          aria-label="主题"
          className="grid grid-cols-3 gap-4"
        >
          {THEME_OPTIONS.map(({ value, label }) => {
            const active = currentTheme === value
            return (
              <SegmentedControlItem
                key={value}
                value={value}
                type="button"
                className="group flex flex-col items-center gap-2 rounded-lg text-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="relative w-full rounded-lg p-0.5 transition-transform active:scale-[0.98] motion-reduce:transition-none">
                  {active && (
                    <motion.span
                      layoutId="settings-theme-ring"
                      transition={PILL_SPRING}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-[0.6rem] ring-2 ring-primary"
                    />
                  )}
                  <ThemePreview theme={value} />
                </div>
                <span
                  className={cn(
                    "text-xs transition-colors",
                    active
                      ? "font-medium text-foreground"
                      : "text-muted-foreground group-hover:text-foreground"
                  )}
                >
                  {label}
                </span>
              </SegmentedControlItem>
            )
          })}
        </SegmentedControl>
      </div>
    </SettingsSection>
  )
}
