import { useId } from "react"
import { Settings2Icon } from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { ProviderIcon } from "./provider-icon"
import type { useModelServices } from "../../hooks/use-model-services"

type State = ReturnType<typeof useModelServices>

/** 概览只表达服务商与模型的归属，配置操作统一进入抽屉。 */
export function ProviderCard({
  provider,
  state,
  onSettings,
}: {
  provider: State["providers"][number]
  state: State
  onSettings: () => void
}) {
  const id = useId()
  const models = state.models.filter(
    (model) => model.providerId === provider.id
  )
  return (
    <Card size="sm" role="region" aria-labelledby={id}>
      <CardContent>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <ProviderIcon presetId={provider.presetId} className="size-5" />
              <h2 id={id} className="truncate text-sm font-medium">
                {provider.name}
              </h2>
              {!provider.enabled && <Badge variant="outline">已停用</Badge>}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onSettings}
              aria-label={`${provider.name} 服务商设置`}
            >
              <Settings2Icon aria-hidden="true" />
              服务商设置
            </Button>
          </div>
          {state.modelList.loading && !state.models.length ? (
            <div role="status" aria-label="正在读取模型" className="flex gap-2">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-5 w-28" />
            </div>
          ) : models.length ? (
            <ul
              aria-label={`${provider.name}的模型`}
              className="flex min-w-0 flex-wrap gap-2"
            >
              {models.map((model) => (
                <li key={model.id} className="max-w-full min-w-0">
                  <Badge variant="secondary" className="max-w-full">
                    <span className="truncate" title={model.modelId}>
                      {model.name}
                    </span>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : !state.modelList.error ? (
            <p className="text-sm text-muted-foreground">暂无模型</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
