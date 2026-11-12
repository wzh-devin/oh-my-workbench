import { useId } from "react"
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
  EmptyDescription,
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
import { ProviderFields } from "./provider-fields"
import { ProviderIcon } from "./provider-icon"
import { useModelServices } from "./use-model-services"

/** 按服务商前置条件逐步展示配置，短表单与完整页脚分别承载。 */
export function ModelServices() {
  const state = useModelServices()
  const id = useId()
  const providerEditor = state.editor === "provider"
  const usableModels = state.models.filter((model) => model.previewVerified)
  const providerOptions = state.providers.map((provider) => ({
    value: provider.id,
    label: provider.name,
    presetId: provider.presetId,
  }))
  const defaultOptions = usableModels.map((model) => ({
    value: model.id,
    label: `${model.name} · ${state.providers.find((provider) => provider.id === model.providerId)?.name}`,
  }))
  const canSave = providerEditor
    ? state.providerReady
    : state.modelReady &&
      Boolean(state.modelDraft.name.trim()) &&
      state.test.status === "success"
  const testReady = providerEditor ? state.providerReady : state.modelReady
  const reason = providerEditor
    ? state.providerReason
    : !state.modelReady
      ? "选择服务商并填写模型 ID 后可测试。"
      : "按当前模型 ID 测试通过后才能保存。"

  return (
    <>
      {!state.providers.length ? (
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
                <EmptyDescription>
                  先添加一个服务商，才能拉取或登记模型。
                </EmptyDescription>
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
                            provider.previewConnection === "success"
                              ? "success-light"
                              : provider.previewConnection === "error"
                                ? "destructive-light"
                                : "outline"
                          }
                        >
                          {provider.previewConnection === "success"
                            ? "连接成功"
                            : provider.previewConnection === "error"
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
                {state.catalogAction.pending ? (
                  <div
                    role="status"
                    aria-label="正在获取模型列表"
                    className="flex flex-col gap-3"
                  >
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : state.models.length ? (
                  <ItemGroup>
                    {state.models.map((model) => (
                      <Item key={model.id} role="listitem" size="sm">
                        <ItemMedia variant="icon">
                          <ProviderIcon
                            presetId={
                              state.providers.find(
                                (provider) => provider.id === model.providerId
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
                            variant={
                              model.previewVerified
                                ? "success-light"
                                : "outline"
                            }
                          >
                            {model.previewVerified ? "测试通过" : "未测试"}
                          </Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => state.openModel(model)}
                          >
                            {model.previewVerified ? "编辑" : "测试模型"}
                          </Button>
                        </ItemActions>
                      </Item>
                    ))}
                  </ItemGroup>
                ) : (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>暂无模型</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                )}
                {state.catalogError && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center gap-2"
                  >
                    <p className="text-sm">{state.catalogError}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void state.fetchModels()}
                    >
                      重试
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
          <SettingGroup legend="模型偏好">
            <SettingRow title="默认模型" labelFor={`${id}-default`} last>
              <div className="flex w-full flex-col gap-2">
                <Select
                  items={defaultOptions}
                  value={state.previewDefaultModelId || null}
                  disabled={!usableModels.length}
                  onValueChange={(value) => {
                    if (
                      typeof value === "string" &&
                      usableModels.some((model) => model.id === value)
                    )
                      state.setPreviewDefaultModelId(value)
                  }}
                >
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
                {!usableModels.length && (
                  <p className="text-xs text-muted-foreground">
                    至少一个模型测试通过后可选择。
                  </p>
                )}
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
        <DialogContent aria-describedby={reason ? `${id}-reason` : undefined}>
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
            {providerEditor ? (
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
            {(!providerEditor ||
              state.formAction.pending ||
              state.test.status !== "idle") && (
              <div
                className="flex flex-wrap items-center gap-2"
                aria-live="polite"
              >
                {!providerEditor && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!testReady || state.formAction.pending}
                    onClick={() => void state.testCurrent()}
                  >
                    {state.formAction.pending && (
                      <Spinner aria-label="正在测试" />
                    )}
                    测试模型
                  </Button>
                )}
                {state.formAction.pending ? (
                  <Badge variant="info-light">测试中</Badge>
                ) : (
                  state.test.status !== "idle" && (
                    <Badge
                      variant={
                        state.test.status === "success"
                          ? "success-light"
                          : "destructive-light"
                      }
                    >
                      {providerEditor
                        ? state.test.status === "success"
                          ? "连接成功"
                          : "连接失败"
                        : state.test.status === "success"
                          ? "测试通过"
                          : "测试失败"}
                    </Badge>
                  )
                )}
              </div>
            )}
            {(reason || state.test.message) && (
              <div aria-live="polite" className="flex flex-col gap-1">
                {reason && (
                  <p
                    id={`${id}-reason`}
                    className="text-xs text-muted-foreground"
                  >
                    {reason}
                  </p>
                )}
                {state.test.message && (
                  <p role="status" className="text-sm">
                    {state.test.message}
                  </p>
                )}
              </div>
            )}
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={state.close}>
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
    </>
  )
}
