import { ServerIcon } from "lucide-react"
import { cn } from "cn"
import { PROVIDER_PRESETS, type ProviderPresetId } from "./provider-presets"

export function ProviderIcon({
  presetId,
  className,
}: {
  presetId?: ProviderPresetId
  className?: string
}) {
  const icon = PROVIDER_PRESETS.find((preset) => preset.id === presetId)?.icon
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center",
        className
      )}
    >
      {icon ? (
        <img src={icon} alt="" className="size-full dark:invert" />
      ) : (
        <ServerIcon className="size-full" />
      )}
    </span>
  )
}
