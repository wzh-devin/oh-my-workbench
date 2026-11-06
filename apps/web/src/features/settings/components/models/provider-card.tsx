import { PlusIcon, Trash2Icon } from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import {
  MODEL_PROTOCOLS,
  type Model,
  type ModelProvider,
  type ModelSelection,
} from "../../model-settings"
import { ProviderIcon } from "./provider-icon"

export type ConnectionStatus = "connected" | "error" | "untested"

/** 连接及其模型共用一张卡片；状态只反映本次页面中完成的真实测试。 */
export function ProviderCard({
  provider,
  selection,
  status,
  disabled,
  onToggle,
  onEdit,
  onAddModel,
  onDefault,
  onRemove,
}: {
  provider: ModelProvider
  selection: ModelSelection | null
  status: ConnectionStatus
  disabled: boolean
  onToggle: (enabled: boolean) => void
  onEdit: () => void
  onAddModel: () => void
  onDefault: (model: Model) => void
  onRemove: (model?: Model) => void
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle
          role="heading"
          aria-level={3}
          className="flex flex-wrap items-center gap-2"
        >
          <ProviderIcon type={provider.type} />
          <span className="min-w-0 break-all">{provider.name}</span>
          {provider.enabled ? (
            <Badge
              variant={
                status === "connected"
                  ? "success-light"
                  : status === "error"
                    ? "destructive-light"
                    : "warning-light"
              }
            >
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full bg-current"
              />
              {status === "connected"
                ? "连接正常"
                : status === "error"
                  ? "连接异常"
                  : "待测试"}
            </Badge>
          ) : (
            <span className="text-xs font-normal text-muted-foreground">
              已停用
            </span>
          )}
        </CardTitle>
        <CardAction>
          <Switch
            checked={provider.enabled}
            disabled={disabled}
            aria-label={`启用 ${provider.name}`}
            onCheckedChange={onToggle}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
            <dt className="text-muted-foreground">接口协议</dt>
            <dd>
              {
                MODEL_PROTOCOLS.find(
                  (option) => option.value === provider.protocol
                )?.label
              }
            </dd>
            <dt className="text-muted-foreground">接口地址</dt>
            <dd className="font-mono break-all">{provider.baseUrl}</dd>
            <dt className="text-muted-foreground">API Key</dt>
            <dd>{provider.configured ? "已配置" : "未配置"}</dd>
          </dl>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={onEdit}
            >
              配置连接
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={disabled}
              aria-label={`删除服务商 ${provider.name}`}
              onClick={() => onRemove()}
            >
              <Trash2Icon aria-hidden />
            </Button>
          </div>
        </div>
        <Separator />
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-medium">可用模型</h4>
          {provider.models.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled || provider.models.length >= 100}
              onClick={onAddModel}
            >
              <PlusIcon aria-hidden />
              添加模型
            </Button>
          )}
        </div>
        {!provider.models.length ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>添加模型后即可设为默认</EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={onAddModel}
              >
                添加模型
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {provider.models.map((model) => {
              const isDefault =
                selection?.providerId === provider.id &&
                selection.modelId === model.id
              return (
                <li
                  key={model.id}
                  className="flex min-w-0 items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="min-w-0 text-sm font-medium break-all">
                        {model.name}
                      </span>
                      {isDefault && <Badge variant="outline">默认</Badge>}
                    </div>
                    <span className="font-mono text-xs break-all text-muted-foreground">
                      {model.id}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {!isDefault && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled || !provider.enabled}
                        onClick={() => onDefault(model)}
                      >
                        设为默认
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={disabled}
                      aria-label={`删除模型 ${model.name}`}
                      onClick={() => onRemove(model)}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
