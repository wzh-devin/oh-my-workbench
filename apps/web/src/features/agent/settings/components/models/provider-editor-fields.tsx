import { Button } from "@/components/ui/button"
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[0, 1].map((field) => (
            <div key={field} className="flex flex-col gap-2">
              <Skeleton className="h-4 w-14" />
              <Skeleton className="h-8 w-full" />
            </div>
          ))}
        </div>
        {[0, 1].map((field) => (
          <div key={field} className="flex flex-col gap-2">
            <Skeleton className="h-4 w-16" />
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
  return <ProviderFields state={state} id={id} />
}
