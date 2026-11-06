import { useId, useState } from "react"
import { PlusIcon, RefreshCwIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkbenchScreen } from "@/features/workbench/components"
import { useModelSettings } from "../../use-model-settings"
import type {
  Model,
  ModelConnectionInput,
  ModelProvider,
} from "../../model-settings"
import { ModelDialog } from "./model-dialog"
import { ProviderCard, type ConnectionStatus } from "./provider-card"
import { ProviderDialog, type ProviderFields } from "./provider-dialog"
import { ProviderIcon } from "./provider-icon"
import "./model-settings.css"

/** 模型设置只编排界面动作，持久化与请求取消集中到业务 Hook。 */
export function ModelSettings() {
  const { setting, status, pending, testing, reload, save, testConnection } =
    useModelSettings()
  const [editing, setEditing] = useState<ModelProvider | "new" | null>(null)
  const [addingModel, setAddingModel] = useState<ModelProvider | null>(null)
  const [removal, setRemoval] = useState<{
    provider: ModelProvider
    model?: Model
  } | null>(null)
  const [connections, setConnections] = useState<
    Record<string, ConnectionStatus>
  >({})
  const id = useId()
  const ready = status === "ready"
  const busy = pending || testing
  const providers = setting?.providers ?? []
  const choices = providers
    .filter((provider) => provider.enabled)
    .flatMap((provider) =>
      provider.models.map((model) => ({
        value: JSON.stringify([provider.id, model.id]),
        label: `${provider.name} / ${model.name}`,
        selection: { providerId: provider.id, modelId: model.id },
      }))
    )
  const selection = setting?.defaultModel ?? null

  /** 合并到最新配置，防止旧弹窗快照覆盖冲突重载后其他连接的改动。 */
  const saveProvider = async (
    fields: ProviderFields,
    status: ConnectionStatus
  ) => {
    if (!setting || !editing) return false
    const target =
      editing === "new"
        ? null
        : providers.find((provider) => provider.id === editing.id)
    if (editing !== "new" && !target) {
      toast.error("服务商已删除，请关闭弹窗后重试")
      return false
    }
    const next = {
      ...(target ?? { id: "", enabled: true, models: [] }),
      ...fields,
    }
    const saved = await save(
      {
        providers: target
          ? providers.map((provider) =>
              provider.id === target.id ? next : provider
            )
          : [...providers, next],
        defaultModel: selection,
      },
      "服务商已保存"
    )
    if (!saved) return false
    const provider = target
      ? saved.providers.find((provider) => provider.id === target.id)
      : saved.providers.find(
          (provider) =>
            !providers.some((previous) => previous.id === provider.id)
        )
    if (provider)
      setConnections((current) => ({
        ...current,
        [provider.id]: status,
      }))
    return true
  }

  /** 只有原地址且未替换密钥的测试，才能更新当前已保存连接的状态。 */
  const testProvider = async (input: ModelConnectionInput) => {
    const passed = await testConnection(input)
    if (passed === null) return null
    const provider = providers.find(
      (provider) => provider.id === input.providerId
    )
    if (
      provider &&
      provider.baseUrl === input.baseUrl &&
      provider.protocol === input.protocol &&
      !input.apiKey
    )
      setConnections((current) => ({
        ...current,
        [provider.id]: passed ? "connected" : "error",
      }))
    return passed
  }

  /** 对重载后的模型集合再次去重，保存失败保持弹窗。 */
  const addModel = async (model: Model) => {
    if (!setting || !addingModel) return false
    const target = providers.find((provider) => provider.id === addingModel.id)
    if (!target) {
      toast.error("服务商已删除，请关闭弹窗后重试")
      return false
    }
    if (target.models.some((existing) => existing.id === model.id)) {
      toast.error("该模型 ID 已添加")
      return false
    }
    return Boolean(
      await save(
        {
          providers: providers.map((provider) =>
            provider.id === target.id
              ? { ...provider, models: [...provider.models, model] }
              : provider
          ),
          defaultModel: selection,
        },
        "模型已添加"
      )
    )
  }

  /** 移除连接或模型时一起清理默认引用，保存成功后才关闭确认框。 */
  const remove = async () => {
    if (!setting || !removal) return
    const { provider, model } = removal
    const nextProviders = model
      ? providers.map((current) =>
          current.id === provider.id
            ? {
                ...current,
                models: current.models.filter(
                  (existing) => existing.id !== model.id
                ),
              }
            : current
        )
      : providers.filter((current) => current.id !== provider.id)
    const clearDefault =
      selection?.providerId === provider.id &&
      (!model || selection.modelId === model.id)
    if (
      await save(
        {
          providers: nextProviders,
          defaultModel: clearDefault ? null : selection,
        },
        model ? "模型已删除" : "服务商已删除"
      )
    )
      setRemoval(null)
  }

  return (
    <WorkbenchScreen
      title="模型"
      actions={
        providers.length > 0 ? (
          <Button
            type="button"
            size="sm"
            disabled={!ready || busy || providers.length >= 20}
            onClick={() => setEditing("new")}
          >
            <PlusIcon aria-hidden />
            添加服务商
          </Button>
        ) : undefined
      }
    >
      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-6 py-4">
        <section aria-label="服务商" className="flex min-w-0 flex-col gap-3">
          <h2 className="text-sm font-medium">服务商</h2>
          {status === "loading" ? (
            <Card size="sm" aria-busy="true" aria-label="正在读取服务商">
              <CardHeader>
                <Skeleton className="h-5 w-32" />
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <Skeleton className="h-4 w-2/3" />
                <Separator />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </CardContent>
            </Card>
          ) : status === "error" ? (
            <div
              role="status"
              className="flex items-center justify-center gap-3 py-4"
            >
              <span className="text-sm text-muted-foreground">
                模型配置读取失败
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={reload}
              >
                <RefreshCwIcon aria-hidden />
                重试
              </Button>
            </div>
          ) : !providers.length ? (
            <Card size="sm">
              <CardContent>
                <Empty>
                  <EmptyHeader>
                    <div
                      className="flex items-center justify-center gap-2 opacity-50 grayscale"
                      aria-hidden="true"
                    >
                      <ProviderIcon type="deepseek" />
                      <ProviderIcon type="compatible" />
                    </div>
                    <EmptyTitle>还没有服务商</EmptyTitle>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setEditing("new")}
                    >
                      <PlusIcon aria-hidden />
                      添加服务商
                    </Button>
                  </EmptyContent>
                </Empty>
              </CardContent>
            </Card>
          ) : (
            providers.map((provider, index) => (
              <div
                key={provider.id}
                className={
                  providers.length < 20 && index < 6
                    ? "model-settings-reveal"
                    : undefined
                }
                style={
                  providers.length < 20 && index < 6
                    ? { animationDelay: `${Math.min(index, 5) * 40}ms` }
                    : undefined
                }
              >
                <ProviderCard
                  provider={provider}
                  selection={selection}
                  status={connections[provider.id] ?? "untested"}
                  disabled={!ready || busy}
                  onToggle={(enabled) =>
                    void save(
                      {
                        providers: providers.map((current) =>
                          current.id === provider.id
                            ? { ...current, enabled }
                            : current
                        ),
                        defaultModel:
                          !enabled && selection?.providerId === provider.id
                            ? null
                            : selection,
                      },
                      enabled ? "服务商已启用" : "服务商已停用"
                    )
                  }
                  onEdit={() => setEditing(provider)}
                  onAddModel={() => setAddingModel(provider)}
                  onDefault={(model) =>
                    void save(
                      {
                        providers,
                        defaultModel: {
                          providerId: provider.id,
                          modelId: model.id,
                        },
                      },
                      "默认模型已更新"
                    )
                  }
                  onRemove={(model) => setRemoval({ provider, model })}
                />
              </div>
            ))
          )}
        </section>
        {choices.length > 0 ? (
          <Card size="sm" className="model-settings-reveal">
            <CardHeader>
              <CardTitle role="heading" aria-level={2}>
                默认模型
              </CardTitle>
            </CardHeader>
            <CardContent>
              <label className="sr-only" htmlFor={`${id}-default`}>
                默认模型
              </label>
              <Select
                items={choices}
                value={
                  selection
                    ? JSON.stringify([selection.providerId, selection.modelId])
                    : null
                }
                disabled={!ready || busy}
                onValueChange={(value) => {
                  const choice = choices.find(
                    (choice) => choice.value === value
                  )
                  if (choice)
                    void save(
                      { providers, defaultModel: choice.selection },
                      "默认模型已更新"
                    )
                }}
              >
                <SelectTrigger id={`${id}-default`} className="w-full min-w-0">
                  <SelectValue placeholder="请选择默认模型" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      <span className="min-w-0 break-all whitespace-normal">
                        {choice.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>
        ) : ready ? (
          <p className="text-xs text-muted-foreground">
            添加服务商并启用模型后，在此选择默认模型
          </p>
        ) : null}
      </div>
      {editing && (
        <ProviderDialog
          provider={editing === "new" ? null : editing}
          busy={busy}
          saving={pending}
          testing={testing}
          ready={ready}
          connection={
            editing === "new"
              ? "untested"
              : (connections[editing.id] ?? "untested")
          }
          onClose={() => setEditing(null)}
          onSave={saveProvider}
          onTest={testProvider}
        />
      )}
      {addingModel && (
        <ModelDialog
          provider={
            providers.find((provider) => provider.id === addingModel.id) ??
            addingModel
          }
          pending={pending}
          ready={ready}
          onClose={() => setAddingModel(null)}
          onSave={addModel}
        />
      )}
      <AlertDialog
        open={Boolean(removal)}
        onOpenChange={(open) => {
          if (!open && !pending) setRemoval(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除{removal?.model ? "模型" : "服务商"}？
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removal?.model?.name ?? removal?.provider.name}
              {removal?.model
                ? "将从可用模型中移除。"
                : "及其模型配置将被移除。"}
              {selection?.providerId === removal?.provider.id &&
              (!removal?.model || selection?.modelId === removal.model.id)
                ? "删除后需要重新选择默认模型。"
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant="destructive"
              disabled={pending || !ready}
              onClick={() => void remove()}
            >
              {pending ? "删除中" : "删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </WorkbenchScreen>
  )
}
