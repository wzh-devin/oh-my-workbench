import { useId, useState } from "react"
import { PlusIcon, ServerIcon } from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { SettingGroup } from "@/features/settings/components/sections/setting-group"
import { SettingRow } from "@/features/settings/components/sections/setting-row"
import { DeleteConfirm } from "@/features/workbench/dialogs"
import { ProviderFields } from "./provider-fields"
import { ProviderIcon } from "./provider-icon"
import { useModelServices } from "./use-model-services"

/** 按服务商前置条件逐步展示配置，短表单与完整页脚分别承载。 */
export function ModelServices() {
  const state = useModelServices()
  const id = useId()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const providerEditor = state.editor === "provider"
  const usableModels = state.models.filter((model) => model.status === "ready")
  const providerOptions = state.providers.map((provider) => ({
    value: provider.id,
    label: provider.name,
    presetId: provider.presetId,
  }))
  const defaultOptions = usableModels.map((model) => ({
    value: model.id,
    label: `${model.name} · ${state.providers.find((provider) => provider.id === model.providerId)?.name}`,
  }))
  const canSave = state.canSave && !state.saveAction.pending
  const models = [...state.models, ...state.catalog]

  return (
    <>
      {state.providerList.loading || state.providerList.error ? (
        <Card size="sm">
          <CardContent>
            {state.providerList.loading ? (
              <div
                role="status"
                aria-label="正在读取服务商"
                className="flex flex-col gap-3"
              >
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle role="alert">
                    {state.providerList.error}
                  </EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={state.providerList.reload}
                  >
                    重试
                  </Button>
                </EmptyContent>
              </Empty>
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
              <EmptyContent>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => state.openProvider()}
                >
                  <PlusIcon aria-hidden="true" />
                  添加服务商
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          <section aria-label="服务商" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">服务商</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => state.openProvider()}
              >
                <PlusIcon aria-hidden="true" />
                添加服务商
              </Button>
            </div>
            <Card size="sm">
              <CardContent>
                <ItemGroup>
                  {state.providers.map((provider) => (
                    <Item key={provider.id} size="sm" role="listitem">
                      <ItemMedia variant="icon">
                        <ProviderIcon presetId={provider.presetId} />
                      </ItemMedia>
                      <ItemContent className="min-w-0">
                        <ItemTitle>{provider.name}</ItemTitle>
                        <ItemDescription className="truncate">
                          {provider.baseUrl}
                        </ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        <Badge
                          variant={
                            provider.connectionStatus === "success"
                              ? "success-light"
                              : provider.connectionStatus === "error"
                                ? "destructive-light"
                                : "outline"
                          }
                        >
                          {provider.connectionStatus === "success"
                            ? "连接成功"
                            : provider.connectionStatus === "error"
                              ? "连接失败"
                              : "未测试"}
                        </Badge>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => state.openProvider(provider)}
                        >
                          编辑
                        </Button>
                      </ItemActions>
                    </Item>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          </section>
          <section aria-label="模型" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">模型</h2>
              <div className="flex flex-wrap items-center gap-2">
                {state.connectedProviders.length > 1 && (
                  <Select
                    items={state.connectedProviders.map((provider) => ({
                      value: provider.id,
                      label: provider.name,
                    }))}
                    value={state.catalogProvider?.id}
                    onValueChange={(value) => {
                      if (typeof value === "string")
                        state.setCatalogProviderId(value)
                    }}
                  >
                    <SelectTrigger size="sm" aria-label="模型目录服务商">
                      <ProviderIcon
                        presetId={state.catalogProvider?.presetId}
                        className="size-4"
                      />
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {state.connectedProviders.map((provider) => (
                          <SelectItem key={provider.id} value={provider.id}>
                            <ProviderIcon
                              presetId={provider.presetId}
                              className="size-4"
                            />
                            {provider.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
                {state.catalogProvider && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={state.catalogAction.pending}
                    onClick={() => void state.fetchModels()}
                  >
                    {state.catalogAction.pending && (
                      <Spinner aria-label="正在获取模型" />
                    )}
                    获取模型列表
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => state.openModel()}
                >
                  <PlusIcon aria-hidden="true" />
                  添加模型
                </Button>
              </div>
            </div>
            <Card size="sm">
              <CardContent>
                {state.modelList.loading || state.catalogAction.pending ? (
                  <div
                    role="status"
                    aria-label={
                      state.modelList.loading
                        ? "正在读取模型"
                        : "正在获取模型列表"
                    }
                    className="flex flex-col gap-3"
                  >
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : state.modelList.error || state.catalogError ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle role="alert">
                        {state.modelList.error || state.catalogError}
                      </EmptyTitle>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={
                          state.modelList.error
                            ? state.modelList.reload
                            : state.fetchModels
                        }
                      >
                        重试
                      </Button>
                    </EmptyContent>
                  </Empty>
                ) : models.length ? (
                  <ItemGroup>
                    {models.map((model) => {
                      const saved = "id" in model
                      const verified = saved && model.status === "ready"
                      const providerId = saved
                        ? model.providerId
                        : state.catalogProvider?.id
                      return (
                        <Item
                          key={saved ? model.id : `catalog:${model.modelId}`}
                          role="listitem"
                          size="sm"
                        >
                          <ItemMedia variant="icon">
                            <ProviderIcon
                              presetId={
                                state.providers.find(
                                  (provider) => provider.id === providerId
                                )?.presetId
                              }
                            />
                          </ItemMedia>
                          <ItemContent className="min-w-0">
                            <ItemTitle>{model.name}</ItemTitle>
                            <ItemDescription>{model.modelId}</ItemDescription>
                          </ItemContent>
                          <ItemActions>
                            <Badge
                              variant={verified ? "success-light" : "outline"}
                            >
                              {verified ? "测试通过" : "未测试"}
                            </Badge>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                saved
                                  ? void state.openModel(model)
                                  : state.chooseCatalog(model)
                              }
                            >
                              {verified ? "编辑" : "测试模型"}
                            </Button>
                          </ItemActions>
                        </Item>
                      )
                    })}
                  </ItemGroup>
                ) : (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>暂无模型</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                )}
              </CardContent>
            </Card>
          </section>
          <SettingGroup legend="模型偏好">
            <SettingRow title="默认模型" labelFor={`${id}-default`} last>
              <div className="flex w-full flex-col gap-2">
                <Select items={defaultOptions} value={null} disabled>
                  <SelectTrigger
                    id={`${id}-default`}
                    size="sm"
                    className="w-full"
                  >
                    <SelectValue
                      placeholder={
                        usableModels.length
                          ? "选择默认模型"
                          : "测试通过后可选择"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {defaultOptions.map((model) => (
                        <SelectItem key={model.value} value={model.value}>
                          {model.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </SettingRow>
          </SettingGroup>
        </div>
      )}
      <Dialog
        open={state.open}
        onOpenChange={(open) => {
          if (!open) state.close()
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {providerEditor && (
                <ProviderIcon
                  presetId={state.providerDraft.presetId}
                  className="size-8"
                />
              )}
              {providerEditor
                ? state.providerDraft.id
                  ? "编辑服务商"
                  : "添加服务商"
                : state.modelDraft.id
                  ? "编辑模型"
                  : "添加模型"}
            </DialogTitle>
          </DialogHeader>
          <form
            id={`${id}-form`}
            onSubmit={(event) => {
              event.preventDefault()
              state.save()
            }}
            className="flex flex-col gap-4"
          >
            {state.detailAction.pending ? (
              <div
                role="status"
                aria-label="正在读取配置"
                className="flex flex-col gap-3"
              >
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : state.detailError ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle role="alert">{state.detailError}</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      providerEditor
                        ? void state.openProvider(state.providerDraft)
                        : void state.openModel(state.modelDraft)
                    }
                  >
                    重试
                  </Button>
                </EmptyContent>
              </Empty>
            ) : providerEditor ? (
              <ProviderFields state={state} id={id} />
            ) : (
              <>
                <Field>
                  <FieldLabel htmlFor={`${id}-provider`}>服务商</FieldLabel>
                  <Select
                    items={providerOptions}
                    value={state.modelDraft.providerId}
                    onValueChange={(value) => {
                      if (typeof value === "string")
                        state.updateModel("providerId", value)
                    }}
                  >
                    <SelectTrigger id={`${id}-provider`} className="w-full">
                      <ProviderIcon
                        presetId={
                          providerOptions.find(
                            (provider) =>
                              provider.value === state.modelDraft.providerId
                          )?.presetId
                        }
                        className="size-4"
                      />
                      <SelectValue placeholder="选择服务商" />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {providerOptions.map((provider) => (
                          <SelectItem
                            key={provider.value}
                            value={provider.value}
                          >
                            <ProviderIcon
                              presetId={provider.presetId}
                              className="size-4"
                            />
                            {provider.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-model-id`}>模型 ID</FieldLabel>
                  <Input
                    id={`${id}-model-id`}
                    className="text-sm"
                    value={state.modelDraft.modelId}
                    onChange={(event) =>
                      state.updateModel("modelId", event.target.value)
                    }
                    placeholder="输入供应商提供的模型 ID"
                    pattern="\S+"
                    maxLength={255}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-model-name`}>显示名称</FieldLabel>
                  <Input
                    id={`${id}-model-name`}
                    className="text-sm"
                    value={state.modelDraft.name}
                    onChange={(event) =>
                      state.updateModel("name", event.target.value)
                    }
                    placeholder="输入模型显示名称"
                    maxLength={100}
                    required
                  />
                </Field>
              </>
            )}
            {!providerEditor &&
              !state.detailAction.pending &&
              !state.detailError && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      !state.modelReady ||
                      state.formAction.pending ||
                      state.saveAction.pending
                    }
                    onClick={() => void state.testCurrent()}
                  >
                    {state.formAction.pending && (
                      <Spinner aria-label="正在测试" />
                    )}
                    测试模型
                  </Button>
                </div>
              )}
          </form>
          <DialogFooter>
            {state.savedRecord && (
              <Button
                type="button"
                variant="destructive"
                disabled={state.saveAction.pending || state.formAction.pending}
                onClick={() => setDeleteOpen(true)}
              >
                删除
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={state.saveAction.pending}
              onClick={state.close}
            >
              取消
            </Button>
            <Button
              type="submit"
              form={`${id}-form`}
              disabled={!canSave || state.formAction.pending}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DeleteConfirm
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={providerEditor ? "删除服务商" : "删除模型"}
        description={`确定删除「${state.savedRecord?.name ?? ""}」？删除后无法恢复。`}
        onConfirm={state.remove}
      />
    </>
  )
}
