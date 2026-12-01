import { useState } from "react"
import { PlusIcon, ServerIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { ProviderCard } from "./provider-card"
import { ProviderSettingsSheet } from "./provider-settings-sheet"
import { useProviderEditor } from "../../hooks/use-provider-editor"
import { useModelServices } from "../../hooks/use-model-services"

export function ModelServices() {
  const state = useModelServices()
  const [providerSnapshot, setProviderSnapshot] =
    useState<(typeof state.providers)[number]>()
  const [session, setSession] = useState(0)
  const providerEditor = useProviderEditor(state)
  // 删除后保留关闭中的抽屉上下文，让 Sheet 完成自己的退出动效。
  const selectedProvider =
    state.providers.find(
      (provider) => provider.id === providerEditor.providerDraft.id
    ) ??
    (providerEditor.savedRecord && "presetId" in providerEditor.savedRecord
      ? providerEditor.savedRecord
      : providerSnapshot)
  const openSettings = (provider: (typeof state.providers)[number]) => {
    setProviderSnapshot(provider)
    setSession((value) => value + 1)
    void providerEditor.openProvider(provider)
  }
  const error = state.providerList.error || state.modelList.error
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold tracking-tight">模型服务</h1>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setProviderSnapshot(undefined)
            setSession((value) => value + 1)
            void providerEditor.openProvider()
          }}
        >
          <PlusIcon aria-hidden="true" />
          添加服务商
        </Button>
      </div>
      {!state.providers.length &&
      (state.providerList.loading || state.providerList.error) ? (
        <Card size="sm">
          <CardContent>
            {state.providerList.loading ? (
              <div
                role="status"
                aria-label="正在读取服务商"
                className="flex flex-col gap-3"
              >
                <Skeleton className="h-7 w-32" />
                <Skeleton className="h-5 w-60" />
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={state.providerList.reload}
                >
                  重试
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : !state.providers.length ? (
        <Card size="sm">
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyMedia>
                  <ServerIcon
                    aria-hidden="true"
                    className="size-6 text-muted-foreground"
                  />
                </EmptyMedia>
                <EmptyTitle>尚未添加服务商</EmptyTitle>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {error && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={
                  state.providerList.error
                    ? state.providerList.reload
                    : state.modelList.reload
                }
              >
                重试
              </Button>
            </div>
          )}
          {state.providers.map((provider) => (
            <ProviderCard
              key={provider.id}
              provider={provider}
              state={state}
              onSettings={() => openSettings(provider)}
            />
          ))}
        </div>
      )}
      <ProviderSettingsSheet
        key={session}
        open={providerEditor.open}
        provider={selectedProvider}
        state={state}
        providerEditor={providerEditor}
        onClose={() => {
          providerEditor.close()
        }}
      />
    </>
  )
}
