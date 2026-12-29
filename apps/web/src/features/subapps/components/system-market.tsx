import { useViewMotion } from "@workbench/ui/use-view-motion"
import { ViewModeSwitch } from "@workbench/ui/view-mode-switch"
import { ViewModeTransition } from "@workbench/ui/view-mode-transition"
import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate } from "react-router"
import {
  ArrowUpCircleIcon,
  BlocksIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  ListIcon,
  MoreHorizontalIcon,
  PanelRightOpenIcon,
  PowerIcon,
  RocketIcon,
  SearchIcon,
  Settings2Icon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import {
  FloatingSheet,
  FloatingSheetFooter,
} from "@/components/shared/floating-sheet"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
import {
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { EmptyState } from "@/features/workbench/components/components"

import { subAppsApi } from "../api/subapps-api"
import {
  APP_STATUS_META,
  formatCount,
  formatPercent,
  formatRelative,
} from "../model/format"
import { AppIcon } from "./app-icon"
import { useMarket } from "../model/market"
import {
  SUB_APP_STATUS,
  VERSION_TAB,
  type CatalogOffer,
  type MarketEntry,
  type SubAppSummary,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { RegionError } from "./region-error"
import { ServiceMonitor } from "./service-monitor"
import {
  UninstallAppDialog,
  type UninstallTarget,
} from "./uninstall-app-dialog"

const MARKET_FILTER = {
  ALL: "all",
  ENABLED: "enabled",
  DISABLED: "disabled",
  UPDATES: "updates",
  AVAILABLE: "available",
} as const
type MarketFilter = (typeof MARKET_FILTER)[keyof typeof MARKET_FILTER]

const VIEW_MODE = {
  GRID: "grid",
  LIST: "list",
} as const
type ViewMode = (typeof VIEW_MODE)[keyof typeof VIEW_MODE]

/** 区分系统应用和目录扩展。 */
function marketTypeLabel(entry: MarketEntry) {
  return entry.system ? "系统应用" : "扩展"
}

/** 计算应用管理入口路由。 */
function resolveManageHref(entry: MarketEntry): string | null {
  if (!entry.installation) return null
  if (entry.system && !entry.published) return null
  return (
    "/apps/" +
    entry.installation +
    (entry.published ? "" : "/configure/" + entry.releaseId)
  )
}

/** 已发布服务显示检查状态，内置模块使用启用状态。 */
function resolveEntryStatus(
  entry: MarketEntry,
  isPending: boolean,
  firstDeploy: boolean,
  deployment?: SubAppSummary
) {
  if (isPending) {
    return {
      variant: "primary-light" as const,
      label: firstDeploy ? "准备中" : "处理中",
    }
  }
  if (firstDeploy) {
    return { variant: "warning-light" as const, label: "待配置" }
  }
  if (!entry.published) {
    return { variant: "info-light" as const, label: "待发布" }
  }
  if (entry.enabled && deployment) return APP_STATUS_META[deployment.status]
  if (entry.enabled) {
    return { variant: "success-light" as const, label: "已启用" }
  }
  return { variant: "outline" as const, label: "已关闭" }
}

type MarketItem = MarketEntry | CatalogOffer
type MarketFailure = { id: string; message: string; retry: () => void }

/** 两个分区都按名称、标识和市场返回的简介搜索。 */
function matchesMarketItem(item: MarketItem, keyword: string) {
  return (
    item.name.toLowerCase().includes(keyword) ||
    item.id.includes(keyword) ||
    (item.summary?.toLowerCase().includes(keyword) ?? false)
  )
}

// 网格列数和首行分隔线都按市场可用宽度切换，避免被可拖动的侧栏挤压。
const marketGrid = "grid min-w-0 grid-cols-1 gap-x-8 @3xl:grid-cols-2"
const marketAction =
  "min-w-14 font-medium text-(--market-accent) hover:text-(--market-accent)"

/** 目录与已安装应用共用列表项，主操作由实际安装和发布状态决定。 */
function MarketRow({
  item,
  compact,
  deployment,
  update,
  pending,
  onInspect,
  onChange,
  onUninstall,
}: {
  item: MarketItem
  compact: boolean
  deployment?: SubAppSummary
  update?: CatalogOffer
  pending: string | null
  onInspect: (id: string) => void
  onChange: (item: MarketItem, next: boolean) => void
  onUninstall: (target: UninstallTarget) => void
}) {
  const { name, id, summary } = item
  const entry = "digest" in item || !item.installation ? null : item
  const manageHref = entry && resolveManageHref(entry)
  const firstDeploy = Boolean(entry?.system && !entry.published)
  const busy = pending === id
  const disabled = pending !== null
  const status =
    entry && resolveEntryStatus(entry, busy, firstDeploy, deployment)
  const showStatus =
    compact ||
    (entry?.enabled &&
      deployment &&
      deployment.status !== SUB_APP_STATUS.RUNNING)
  const canToggle = entry && entry.published
  const installation = entry?.installation
  return (
    <li
      aria-label={name}
      className={cn(
        "relative flex min-w-0 items-center gap-3 before:absolute before:inset-e-0 before:top-0 before:border-t before:border-border first:before:hidden",
        compact
          ? "py-3 before:start-11"
          : "py-4 before:start-13 @3xl:nth-2:before:hidden"
      )}
    >
      <IconTile
        size={compact ? "sm" : "default"}
        variant="outline"
        aria-hidden="true"
      >
        <AppIcon app={item} />
      </IconTile>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3
            title={name}
            className="min-w-0 truncate text-sm font-medium tracking-tight"
          >
            {/* 详情按钮的点击区域覆盖图标和简介，独立操作保持在上层。 */}
            {entry ? (
              <button
                type="button"
                aria-label={name + "详情"}
                aria-haspopup="dialog"
                onClick={() => onInspect(id)}
                className="block max-w-full cursor-pointer truncate text-left transition-colors outline-none after:absolute after:inset-0 hover:text-(--market-accent) focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {name}
              </button>
            ) : (
              name
            )}
          </h3>
          {"digest" in item && (
            <span className="max-w-full truncate text-xs text-muted-foreground">
              {item.version}
            </span>
          )}
          {showStatus && status && (
            <Badge variant={status.variant}>{status.label}</Badge>
          )}
          {deployment && deployment.pendingRelease > 0 && (
            <Badge variant="info-light" className="max-w-full">
              <span className="truncate text-foreground">
                {deployment.pendingVersion} 待部署
              </span>
            </Badge>
          )}
        </div>
        {summary && (
          <p className="truncate text-xs text-muted-foreground" title={summary}>
            {summary}
          </p>
        )}
      </div>
      <div className="relative flex max-w-28 shrink-0 flex-wrap items-center justify-end gap-1 @lg:max-w-none">
        {busy ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled
            aria-busy="true"
          >
            <Spinner aria-hidden="true" />
            <span role="status">处理中</span>
          </Button>
        ) : !entry || firstDeploy || (canToggle && !entry.enabled) ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className={marketAction}
            disabled={disabled}
            onClick={() => onChange(item, true)}
          >
            {!entry ? "安装" : firstDeploy ? "配置部署" : "启用"}
          </Button>
        ) : entry.enabled && entry.href ? (
          <Button
            size="sm"
            variant="secondary"
            className={marketAction}
            nativeButton={false}
            render={<Link to={entry.href} />}
          >
            打开
          </Button>
        ) : manageHref ? (
          <Button
            size="sm"
            variant="secondary"
            className={marketAction}
            nativeButton={false}
            render={<Link to={manageHref} />}
          >
            {entry.published ? "服务详情" : "配置"}
          </Button>
        ) : null}
        {update && !busy && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className={marketAction}
            disabled={disabled}
            onClick={() => onChange(update, true)}
          >
            更新
          </Button>
        )}
        {entry && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={name + "更多操作"}
                  className="text-muted-foreground"
                />
              }
            >
              <MoreHorizontalIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onInspect(id)}>
                <PanelRightOpenIcon aria-hidden="true" />
                应用详情
              </DropdownMenuItem>
              {manageHref && (
                <DropdownMenuItem render={<Link to={manageHref} />}>
                  <Settings2Icon aria-hidden="true" />
                  {entry.published ? "服务详情" : "配置"}
                </DropdownMenuItem>
              )}
              {canToggle && (
                <DropdownMenuItem
                  disabled={disabled}
                  onClick={() => onChange(entry, !entry.enabled)}
                >
                  <PowerIcon aria-hidden="true" />
                  {entry.enabled ? "停用" : "启用"}
                </DropdownMenuItem>
              )}
              {installation && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={disabled}
                    onClick={() => onUninstall({ id: installation, name })}
                  >
                    <Trash2Icon aria-hidden="true" />
                    卸载应用
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  )
}

/** 市场网格与列表共用工具栏，已安装应用和可安装目录一起切换。 */
export function SystemMarket({
  deployments,
  catalogRevision,
  onReload,
}: {
  deployments: SubAppSummary[]
  catalogRevision: number
  onReload: () => Promise<void>
}) {
  const { entries, loading, error, reload, setEnabled, refreshMarket } =
    useMarket()
  const catalog = useResource(subAppsApi.catalog, [catalogRevision])
  const navigate = useNavigate()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [failure, setFailure] = useState<MarketFailure | null>(null)
  const [filter, setFilter] = useState<MarketFilter>(MARKET_FILTER.ALL)
  const [query, setQuery] = useState("")
  const [viewMode, setViewMode] = useState<ViewMode>(VIEW_MODE.GRID)
  // 筛选只淡入结果，布局切换由 ViewModeTransition 同步处理新旧视图。
  const results = useViewMotion(filter)
  const [uninstall, setUninstall] = useState<UninstallTarget | null>(null)
  const [inspectedId, setInspectedId] = useState<string | null>(null)

  useEffect(() => {
    /** 按下 `/` 键快速聚焦搜索框。 */
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  const deploymentById = useMemo(
    () => new Map(deployments.map((item) => [item.id, item])),
    [deployments]
  )

  // 预置包卸载后仍由市场提供，尚未生成安装记录时与外部目录一起列入可安装。
  const { installed, discoverOffers, updateByEntryId } = useMemo(() => {
    const installed: MarketEntry[] = []
    const discoverOffers: MarketItem[] = []
    const updateByEntryId = new Map<string, CatalogOffer>()
    for (const entry of entries) {
      if (!entry.installation) discoverOffers.push(entry)
      else installed.push(entry)
    }
    const byId = new Map(installed.map((entry) => [entry.id, entry]))
    for (const offer of catalog.data ?? []) {
      const entry = byId.get(offer.id)
      if (!entry) discoverOffers.push(offer)
      else if (entry.installation && entry.installedDigest !== offer.digest) {
        updateByEntryId.set(offer.id, offer)
      }
    }
    return { installed, discoverOffers, updateByEntryId }
  }, [entries, catalog.data])

  const counts = useMemo(() => {
    let enabledCount = 0
    let disabledCount = 0
    for (const entry of installed) {
      if (entry.enabled) enabledCount++
      else disabledCount++
    }
    return {
      total: installed.length,
      enabled: enabledCount,
      disabled: disabledCount,
      updates: updateByEntryId.size,
    }
  }, [installed, updateByEntryId])

  const keyword = query.trim().toLowerCase()
  const filteredEntries = useMemo(() => {
    return installed.filter((entry) => {
      if (filter === MARKET_FILTER.AVAILABLE) return false
      if (filter === MARKET_FILTER.ENABLED && !entry.enabled) return false
      if (filter === MARKET_FILTER.DISABLED && entry.enabled) return false
      if (filter === MARKET_FILTER.UPDATES && !updateByEntryId.has(entry.id)) {
        return false
      }
      return !keyword || matchesMarketItem(entry, keyword)
    })
  }, [installed, filter, keyword, updateByEntryId])

  const filteredDiscoverOffers = useMemo(() => {
    if (filter !== MARKET_FILTER.ALL && filter !== MARKET_FILTER.AVAILABLE)
      return []
    if (!keyword) return discoverOffers
    return discoverOffers.filter((item) => matchesMarketItem(item, keyword))
  }, [discoverOffers, keyword, filter])

  const inspectedEntry = useMemo(
    () => installed.find((entry) => entry.id === inspectedId) ?? null,
    [installed, inspectedId]
  )

  /** 源码应用进入版本发布，已有制品直接配置，发布后才可启停。 */
  async function change(entry: MarketItem, next: boolean) {
    setPending(entry.id)
    setFailure(null)
    try {
      if ("digest" in entry || (entry.system && !entry.published)) {
        const installed =
          "digest" in entry
            ? await subAppsApi.install(entry.id, entry.digest)
            : await subAppsApi.prepareSystem(entry.id)
        await refreshMarket()
        navigate(
          installed.releaseId
            ? `/apps/${installed.installation}/configure/${installed.releaseId}`
            : `/apps/${installed.installation}/versions?tab=${VERSION_TAB.RELEASES}`
        )
      } else {
        await setEnabled(entry, next)
        await onReload()
        toast.success(next ? `已启用 ${entry.name}` : `已关闭 ${entry.name}`, {
          action: {
            label: "撤销",
            onClick: () => void change(entry, !next),
          },
        })
      }
    } catch (cause) {
      setFailure({
        id: entry.id,
        retry: () => void change(entry, next),
        message:
          cause instanceof Error ? cause.message : "无法更新应用，请重试",
      })
    } finally {
      setPending(null)
    }
  }

  const hasActiveFilter = filter !== MARKET_FILTER.ALL || keyword.length > 0

  const noMatches = !filteredEntries.length && !filteredDiscoverOffers.length
  // 目录和已安装应用独立返回，两个请求都有结果后再判断是否为空。
  const resultsReady = !loading && !error && !catalog.loading && !catalog.error

  const compact = viewMode === VIEW_MODE.LIST
  const groups = [
    { title: "可安装", items: error ? [] : filteredDiscoverOffers },
    { title: "已添加到工作台", items: filteredEntries },
  ]

  return (
    <section
      aria-labelledby="market-heading"
      className="@container mx-auto flex min-h-0 w-full max-w-7xl min-w-0 flex-1 flex-col gap-4 p-4 [--market-accent:var(--color-blue-600)] sm:p-6 dark:[--market-accent:var(--color-blue-400)]"
    >
      <div className="flex shrink-0 flex-col gap-3 @2xl:flex-row @2xl:items-center @2xl:justify-between">
        <h1 id="market-heading" className="sr-only">
          应用市场
        </h1>
        <SegmentedSwitch<MarketFilter>
          aria-label="筛选应用市场"
          className="w-full flex-wrap @2xl:w-auto"
          value={filter}
          onValueChange={(next) => {
            if (next) setFilter(next)
          }}
        >
          {[
            {
              value: MARKET_FILTER.ALL,
              label: "全部",
              count: counts.total + discoverOffers.length,
            },
            {
              value: MARKET_FILTER.AVAILABLE,
              label: "可安装",
              count: discoverOffers.length,
            },
            {
              value: MARKET_FILTER.ENABLED,
              label: "已启用",
              count: counts.enabled,
            },
            {
              value: MARKET_FILTER.DISABLED,
              label: "未启用",
              count: counts.disabled,
            },
            {
              value: MARKET_FILTER.UPDATES,
              label: "有更新",
              count: counts.updates,
            },
          ].map(({ value, label, count }) => (
            <SegmentedSwitchItem
              value={value}
              key={value}
              className="flex-1 @2xl:flex-none"
            >
              {label}
              <span className="hidden text-muted-foreground tabular-nums @min-[350px]:inline">
                {count}
              </span>
            </SegmentedSwitchItem>
          ))}
        </SegmentedSwitch>
        <div className="flex min-w-0 items-center gap-2">
          <InputGroup className="@2xl:w-56">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.stopPropagation()
                  setQuery("")
                }
              }}
              placeholder="搜索应用"
              aria-label="搜索应用"
            />
            <InputGroupAddon align="inline-end">
              {query ? (
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  aria-label="清空搜索"
                  onClick={() => {
                    setQuery("")
                    searchInputRef.current?.focus()
                  }}
                >
                  <XIcon aria-hidden="true" />
                </InputGroupButton>
              ) : (
                <Kbd>/</Kbd>
              )}
            </InputGroupAddon>
          </InputGroup>
          <ViewModeSwitch<ViewMode>
            aria-label="切换视图"
            value={viewMode}
            onValueChange={setViewMode}
            options={[
              {
                value: VIEW_MODE.GRID,
                label: "网格视图",
                icon: <LayoutGridIcon aria-hidden="true" />,
              },
              {
                value: VIEW_MODE.LIST,
                label: "列表视图",
                icon: <ListIcon aria-hidden="true" />,
              },
            ]}
          />
        </div>
      </div>

      {error && <RegionError message={error} onRetry={() => void reload()} />}
      {failure && failure.id !== inspectedEntry?.id && (
        <RegionError message={failure.message} onRetry={failure.retry} />
      )}

      {catalog.error && (
        <RegionError
          message={catalog.error}
          onRetry={() => void catalog.reload()}
        />
      )}
      <ViewModeTransition
        ref={results}
        value={viewMode}
        className="gap-4 overflow-auto"
      >
        {(loading || (catalog.loading && !catalog.data)) && (
          <div
            role="status"
            aria-label="正在加载应用"
            className={compact ? "grid" : marketGrid}
          >
            {Array.from({ length: loading ? 4 : 2 }, (_, index) => (
              <div
                key={index}
                className={cn(
                  "flex items-center gap-3",
                  compact ? "py-3" : "py-4"
                )}
              >
                <Skeleton className={compact ? "size-8" : "size-10"} />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-3 w-36 max-w-full" />
                </div>
                <Skeleton className="h-7 w-14" />
              </div>
            ))}
          </div>
        )}
        {!loading &&
          groups.map(
            ({ title, items }) =>
              items.length > 0 && (
                <section key={title}>
                  <h2 className="flex items-baseline gap-2 text-sm font-semibold tracking-tight">
                    {title}
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">
                      {items.length}
                    </span>
                  </h2>
                  <ul className={compact ? "grid grid-cols-1" : marketGrid}>
                    {items.map((item) => (
                      <MarketRow
                        key={item.id}
                        item={item}
                        compact={compact}
                        deployment={
                          "installation" in item && item.installation
                            ? deploymentById.get(item.installation)
                            : undefined
                        }
                        update={updateByEntryId.get(item.id)}
                        pending={pending}
                        onInspect={setInspectedId}
                        onChange={change}
                        onUninstall={setUninstall}
                      />
                    ))}
                  </ul>
                </section>
              )
          )}
        {resultsReady && noMatches && (
          <EmptyState
            title={hasActiveFilter ? "没有匹配的应用" : "暂无系统应用"}
            icon={hasActiveFilter ? SearchIcon : BlocksIcon}
            action={hasActiveFilter ? "清空筛选" : "刷新"}
            onAction={() => {
              if (hasActiveFilter) {
                setFilter(MARKET_FILTER.ALL)
                setQuery("")
              } else {
                void reload()
                void catalog.reload()
              }
            }}
          />
        )}
      </ViewModeTransition>
      <UninstallAppDialog
        app={uninstall}
        onClose={() => setUninstall(null)}
        onSettled={onReload}
      />

      <AppInspectorSheet
        entry={inspectedEntry}
        failure={failure}
        deployment={
          inspectedEntry?.installation
            ? deploymentById.get(inspectedEntry.installation)
            : undefined
        }
        updateOffer={
          inspectedEntry ? updateByEntryId.get(inspectedEntry.id) : undefined
        }
        pending={pending}
        onClose={() => setInspectedId(null)}
        onChange={change}
      />
    </section>
  )
}

/** 仅在已发布应用的抽屉内请求监控，失败时保留列表快照中的汇总值。 */
function MarketMonitor({ app }: { app: SubAppSummary }) {
  const { data, error, reload } = useResource(
    (signal) => subAppsApi.health(app.id, signal),
    [app.id, app.liveRelease, app.status]
  )
  if (error) {
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>服务监控</CardTitle>
          <CardDescription>
            近 24 小时可用率 {formatPercent(app.availability)}，网关请求{" "}
            {formatCount(app.requests24h)} 次
          </CardDescription>
        </CardHeader>
        <CardContent>
          <RegionError message={error} onRetry={() => void reload()} />
        </CardContent>
      </Card>
    )
  }
  if (!data) {
    return (
      <Card size="sm" role="status" aria-label="正在加载服务监控">
        <CardHeader>
          <CardTitle>服务监控</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-48 w-full" />
        </CardContent>
      </Card>
    )
  }
  return <ServiceMonitor data={data} status={app.status} compact />
}

/** 右侧悬浮详情抽屉，用于查看应用状态、运行数据并执行启停与跳转。 */
function AppInspectorSheet({
  entry,
  failure,
  deployment,
  updateOffer,
  pending,
  onClose,
  onChange,
}: {
  entry: MarketEntry | null
  failure: MarketFailure | null
  deployment?: SubAppSummary
  updateOffer?: CatalogOffer
  pending: string | null
  onClose: () => void
  onChange: (target: MarketItem, next: boolean) => void
}) {
  if (!entry) {
    return (
      <FloatingSheet open={false} onOpenChange={() => undefined}>
        <span />
      </FloatingSheet>
    )
  }

  const firstDeploy = Boolean(entry.system && !entry.published)
  const isPending = pending === entry.id
  const status = resolveEntryStatus(entry, isPending, firstDeploy, deployment)
  const manageHref = resolveManageHref(entry)
  const typeBadge = marketTypeLabel(entry)

  return (
    <FloatingSheet
      open={Boolean(entry)}
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetHeader className="border-b">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <IconTile variant="outline" aria-hidden="true">
              <AppIcon app={entry} />
            </IconTile>
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="wrap-anywhere">{entry.name}</SheetTitle>
                <Badge variant="outline">{typeBadge}</Badge>
                <Badge variant={status.variant}>{status.label}</Badge>
              </div>
              {entry.summary && (
                <SheetDescription className="wrap-anywhere">
                  {entry.summary}
                </SheetDescription>
              )}
            </div>
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="关闭详情"
            onClick={onClose}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      </SheetHeader>

      {/* 图表加载后让抽屉正文滚动，避免卡片收缩并裁掉坐标轴。 */}
      <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-1 gap-4 overflow-auto p-5">
        {failure?.id === entry.id && (
          <RegionError message={failure.message} onRetry={failure.retry} />
        )}
        {entry.published && (
          <Card size="sm">
            <CardHeader>
              <CardTitle>启用状态</CardTitle>
              <CardDescription className="text-xs">
                {entry.enabled
                  ? "已显示在左侧导航，关闭后保留数据"
                  : "开启后将显示在左侧导航"}
              </CardDescription>
              <CardAction className="flex self-center">
                <Switch
                  aria-label={`切换 ${entry.name}`}
                  checked={entry.enabled}
                  disabled={pending !== null}
                  onCheckedChange={(next) => onChange(entry, next)}
                />
              </CardAction>
            </CardHeader>
          </Card>
        )}

        {deployment && deployment.liveRelease > 0 && (
          <MarketMonitor app={deployment} />
        )}
        <Card size="sm">
          <CardHeader>
            <CardTitle>应用信息</CardTitle>
          </CardHeader>
          <CardContent className="@container">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 text-sm @lg:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
              <dt className="text-muted-foreground">标识</dt>
              <dd className="truncate font-mono text-xs" title={entry.id}>
                {entry.id}
              </dd>
              <dt className="text-muted-foreground">类型</dt>
              <dd>{entry.system ? "系统应用" : "子应用"}</dd>
              {deployment && (
                <>
                  <dt className="text-muted-foreground">线上版本</dt>
                  <dd
                    className="truncate tabular-nums"
                    title={deployment.liveVersion}
                  >
                    {deployment.liveRelease ? deployment.liveVersion : "—"}
                  </dd>
                </>
              )}
              {"version" in entry && (
                <>
                  <dt className="text-muted-foreground">安装包版本</dt>
                  <dd
                    className="truncate font-mono text-xs"
                    title={entry.version}
                  >
                    {entry.version}
                  </dd>
                </>
              )}
              {deployment && (
                <>
                  <dt className="col-start-1 text-muted-foreground">
                    最近部署
                  </dt>
                  <dd className="tabular-nums @lg:col-span-3">
                    {deployment.lastDeployment
                      ? `#${deployment.lastDeployment.number} · ${formatRelative(deployment.lastDeployment.createdAt)}`
                      : "—"}
                  </dd>
                </>
              )}
              <dt className="col-start-1 text-muted-foreground">入口</dt>
              <dd
                className="truncate text-muted-foreground @lg:col-span-3"
                title={entry.href}
              >
                {entry.href || "—"}
              </dd>
            </dl>
          </CardContent>
        </Card>
      </div>

      <FloatingSheetFooter className="justify-between">
        <div className="flex items-center gap-2">
          {manageHref && (
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link to={manageHref} onClick={onClose} />}
            >
              <Settings2Icon aria-hidden="true" />
              {entry.published ? "服务详情" : "配置"}
            </Button>
          )}
          {updateOffer && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending !== null}
              onClick={() => onChange(updateOffer, true)}
            >
              {pending === updateOffer.id ? (
                <Spinner />
              ) : (
                <ArrowUpCircleIcon aria-hidden="true" />
              )}
              更新 {updateOffer.version}
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {firstDeploy ? (
            <Button
              type="button"
              size="sm"
              disabled={pending !== null}
              onClick={() => onChange(entry, true)}
            >
              {isPending ? <Spinner /> : <RocketIcon aria-hidden="true" />}
              配置部署
            </Button>
          ) : entry.enabled && entry.href ? (
            <Button
              size="sm"
              nativeButton={false}
              render={<Link to={entry.href} onClick={onClose} />}
            >
              打开
              <ExternalLinkIcon aria-hidden="true" />
            </Button>
          ) : (
            !entry.enabled &&
            entry.published && (
              <Button
                type="button"
                size="sm"
                disabled={pending !== null}
                onClick={() => onChange(entry, true)}
              >
                {isPending && <Spinner />}
                启用
              </Button>
            )
          )}
        </div>
      </FloatingSheetFooter>
    </FloatingSheet>
  )
}
