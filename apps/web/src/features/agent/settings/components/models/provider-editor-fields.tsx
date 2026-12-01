import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { ProviderFields } from "./provider-fields"
import type { useProviderEditor } from "../../hooks/use-provider-editor"

export function ProviderEditorFields({
  state,
  id,
}: {
  state: ReturnType<typeof useProviderEditor>
  id: string
}) {
  if (state.detailAction.pending)
    return (
      <div
        role="status"
        aria-label="正在读取配置"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-16" />
          <Skeleton className="h-8 w-full" />
        </div>
        <Separator />
        {[0, 1, 2].map((field) => (
          <div
            key={field}
            className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4"
          >
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-8 w-full" />
          </div>
        ))}
      </div>
    )
  if (state.detailError)
    return (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void state.openProvider(state.providerDraft)}
        >
          重试
        </Button>
      </div>
    )
  return <ProviderFields state={state} id={id} layout="properties" />
}
