import { useState } from "react"
import { PencilIcon, RefreshCwIcon, SearchIcon } from "lucide-react"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { modelCapabilities } from "../../model/model-capabilities"
import { ModelSettingsDialog } from "./model-settings-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { ServiceEntry } from "../../hooks/use-model-services"
import type {
  useProviderCatalog,
  CatalogRow,
} from "../../hooks/use-provider-catalog"
import { ProviderIcon } from "./provider-icon"

/** 只展示有来源的能力和窗口，优先使用服务端解析后的实际配置。 */
function ModelInfo({
  row,
  defaultContext,
}: {
  row: CatalogRow
  defaultContext: unknown
}) {
  const { capabilities, modalities, limits } = row.config
  const vision = capabilities?.vision ?? modalities?.input?.includes("image")
  const context =
    row.saved?.contextWindow ??
    limits?.context ??
    (row.saved ? undefined : defaultContext)
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs whitespace-nowrap @md/panel:max-w-1/2 @md/panel:justify-end">
      {modelCapabilities.map(({ key, label, icon: Icon, color }) =>
        (key === "vision" ? vision : capabilities?.[key]) ? (
          <Tooltip key={key}>
            <TooltipTrigger
              render={<span className="inline-flex items-center" />}
            >
              <Icon aria-hidden="true" className={"size-4 " + color} />
              <span className="sr-only">{label}</span>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        ) : null
      )}
      {typeof context === "number" && (
        <span
          className="text-muted-foreground tabular-nums"
          title={context.toLocaleString() + " tokens"}
        >
          上下文{" "}
          {context >= 1000000
            ? Number((context / 1000000).toFixed(2)) + "M"
            : context >= 1000
              ? Number((context / 1000).toFixed(1)) + "K"
              : context}
        </span>
      )}
    </span>
  )
}

/** 在合并后的完整目录中检索，已启用项优先展示，分页不影响开关状态。 */
export function ProviderModelList({
  service,
  catalog,
  busy,
  save,
  onRefresh,
  reload,
}: {
  service: ServiceEntry
  catalog: ReturnType<typeof useProviderCatalog>
  busy: boolean
  save: (row?: CatalogRow, enabled?: boolean) => void
  onRefresh: () => boolean
  reload: () => void
}) {
  const [editing, setEditing] = useState<{
    row: CatalogRow
    trigger: HTMLButtonElement
  }>()
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(50)
  const { preset, record } = service
  const { rows, loading, previewing, saving, target, saveError, catalogError } =
    catalog
  const fetching = loading || previewing
  const defaults = record
    ? record.config.modelLimits
    : preset && "limits" in preset && catalog.baseUrl === preset.baseUrl
      ? preset.limits
      : undefined
  const defaultContext =
    defaults && typeof defaults === "object" && "context" in defaults
      ? defaults.context
      : undefined
  const keyword = query.trim().toLowerCase()
  const visible = rows.filter((row) =>
    (row.name + " " + row.modelId).toLowerCase().includes(keyword)
  )
  const enabled = service.active
    ? service.models.filter((model) => model.enabled).length
    : 0
  const active: CatalogRow[] = [],
    inactive: CatalogRow[] = []
  for (const row of visible) {
    if (record?.enabled && row.saved?.enabled) active.push(row)
    else inactive.push(row)
  }
  const groups = [
    { label: "已启用", items: active.slice(0, limit) },
    {
      label: "未启用",
      items: inactive.slice(0, Math.max(0, limit - active.length)),
    },
  ]
  /** 通过连接校验后回到完整列表，避免搜索条件遮住新模型。 */
  function refresh() {
    if (!onRefresh()) return
    setQuery("")
    setLimit(50)
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex items-center gap-2">
          <h3 className="shrink-0 text-sm font-semibold">模型列表</h3>
          {!previewing && (
            <span role="status" className="text-xs text-muted-foreground">
              已启用 {enabled} / {rows.length}
            </span>
          )}
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 @lg/panel:w-auto">
          <InputGroup className="min-w-28 flex-1 @lg/panel:w-48 @lg/panel:flex-none">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="搜索模型"
              placeholder="搜索模型"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setLimit(50)
              }}
            />
          </InputGroup>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || previewing}
            onClick={refresh}
          >
            {fetching ? (
              <Spinner aria-hidden="true" />
            ) : (
              <RefreshCwIcon aria-hidden="true" />
            )}
            {fetching ? "获取中" : "获取模型列表"}
          </Button>
        </div>
      </div>
      {catalogError && (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="wrap-anywhere">
            {catalogError}
          </AlertDescription>
          <AlertAction>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={refresh}
            >
              重试
            </Button>
          </AlertAction>
        </Alert>
      )}
      {saveError && (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="wrap-anywhere">
            {saveError}
          </AlertDescription>
          <AlertAction>
            {target && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  save(
                    rows.find((row) => row.modelId === target.id),
                    target.enabled
                  )
                }
              >
                重试
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={reload}
            >
              重新加载
            </Button>
          </AlertAction>
        </Alert>
      )}
      {!rows.length ? (
        fetching ? (
          <div
            role="status"
            aria-label="正在获取模型"
            className="flex flex-col gap-2"
          >
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : (
          !catalogError && (
            <p
              role="status"
              className="py-6 text-center text-sm text-muted-foreground"
            >
              {catalog.ready
                ? "点击「获取模型列表」加载服务商的模型"
                : service.key === "custom"
                  ? "填写连接信息后获取模型列表"
                  : "填写 API Key 后获取模型列表"}
            </p>
          )
        )
      ) : !visible.length ? (
        <div
          role="status"
          className="flex flex-col items-center gap-2 py-6 text-sm text-muted-foreground"
        >
          没有匹配的模型
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setQuery("")
              setLimit(50)
            }}
          >
            清空搜索
          </Button>
        </div>
      ) : (
        <>
          {groups.map(
            ({ label, items }) =>
              items.length > 0 && (
                <div key={label} className="flex flex-col gap-1">
                  <h4 className="text-xs text-muted-foreground">{label}</h4>
                  <ul aria-label={label + "模型"}>
                    {items.map((row) => {
                      const { saved, modelId } = row
                      const checked = !!(record?.enabled && saved?.enabled)
                      const pending = saving && target?.id === modelId
                      const title = checked ? "停用" : "验证并启用"
                      return (
                        <li
                          key={modelId}
                          className="flex min-w-0 items-center gap-3 py-3"
                        >
                          <button
                            type="button"
                            className="group/model flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md text-left outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed"
                            aria-label={"编辑模型 " + row.name}
                            aria-haspopup="dialog"
                            disabled={busy}
                            onClick={(event) =>
                              setEditing({
                                row,
                                trigger: event.currentTarget,
                              })
                            }
                          >
                            <ProviderIcon
                              presetId={service.presetId}
                              modelId={modelId}
                            />
                            <span className="flex min-w-0 flex-1 flex-col gap-2 @md/panel:flex-row @md/panel:items-center @md/panel:justify-between">
                              <span className="flex min-w-0 flex-col gap-1">
                                <span className="flex min-w-0 items-center gap-1.5 leading-none font-medium">
                                  <span className="truncate" title={row.name}>
                                    {row.name}
                                  </span>
                                  <PencilIcon
                                    aria-hidden="true"
                                    className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/model:opacity-100 group-focus-visible/model:opacity-100 motion-reduce:transition-none"
                                  />
                                </span>
                                {row.name !== modelId && (
                                  <span
                                    className="truncate font-mono text-xs text-muted-foreground"
                                    title={modelId}
                                  >
                                    {modelId}
                                  </span>
                                )}
                              </span>
                              {!pending && (
                                <ModelInfo
                                  row={row}
                                  defaultContext={defaultContext}
                                />
                              )}
                            </span>
                          </button>
                          {pending ? (
                            <span
                              role="status"
                              className="flex items-center gap-1 text-xs"
                            >
                              <Spinner aria-hidden="true" />
                              {target?.enabled ? "验证中" : "停用中"}
                            </span>
                          ) : checked && saved?.status !== "ready" ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => save(row)}
                            >
                              重新验证
                            </Button>
                          ) : null}
                          <Switch
                            title={title + " " + row.name}
                            aria-label={"启用 " + row.name}
                            checked={checked}
                            disabled={busy || record?.enabled === false}
                            onCheckedChange={(next) => save(row, next)}
                          />
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
          )}
          {visible.length > limit && (
            <div className="flex justify-center pt-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setLimit(limit + 50)}
              >
                显示更多（剩余 {visible.length - limit}）
              </Button>
            </div>
          )}
        </>
      )}
      {editing && (
        <ModelSettingsDialog
          {...editing}
          presetId={service.presetId}
          catalog={catalog}
          defaults={defaults}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}
