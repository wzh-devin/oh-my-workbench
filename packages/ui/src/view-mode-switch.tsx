import type { ReactNode } from "react"
import { ToggleGroup, ToggleGroupItem } from "./toggle-group"

type ViewModeSwitchProps<Mode extends string> = {
  "aria-label": string
  className?: string
  value: Mode
  onValueChange: (value: Mode) => void
  options: readonly { value: Mode; label: string; icon: ReactNode }[]
}

/** 在互斥的视图间切换，重复点击当前视图时保留选中项。 */
export function ViewModeSwitch<Mode extends string>({
  value,
  onValueChange,
  options,
  ...props
}: ViewModeSwitchProps<Mode>) {
  return (
    <ToggleGroup<Mode>
      {...props}
      variant="outline"
      size="sm"
      spacing={0}
      value={[value]}
      onValueChange={([next]) => {
        if (next !== undefined) onValueChange(next)
      }}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={option.label}
          title={option.label}
        >
          {option.icon}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
