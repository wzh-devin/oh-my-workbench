import { useViewMotion } from "@workbench/ui/use-view-motion"
import { ViewModeTransition } from "@workbench/ui/view-mode-transition"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router"
import {
  ArrowUpRightIcon,
  ActivityIcon,
  ChartNoAxesColumnIcon,
  BlocksIcon,
  ExternalLinkIcon,
  HistoryIcon,
  LayoutGridIcon,
  PanelRightOpenIcon,
  RocketIcon,
  SearchIcon,
  Settings2Icon,
  TableIcon,
  TerminalIcon,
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
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
import { ViewModeSwitch } from "@workbench/ui/view-mode-switch"
import { EmptyState } from "@/features/workbench/components/components"
import {
  RecordsGrid,
  type RecordColumn,
} from "@/features/workbench/components/records-grid"
import { formatDateTime } from "@/lib/format-date-time"

import { subAppsApi } from "../api/subapps-api"
import {
  DEPLOYMENT_STATUS_META,
  EVENT_KIND_LABEL,
  formatCount,
  formatPercent,
  formatRelative,
  stripAnsi,
  phaseLabels,
  STEP_LABEL,
} from "../model/format"
import {
  INSTANCE_STATE,
  DEPLOYMENT_STATUS,
  VERSION_TAB,
  type AppMonitor,
  SUB_APP_STATUS,
  type SubAppSummary,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { RegionError } from "./region-error"
import { AppIcon, AppSummaryHelp } from "./app-icon"
import {
  APP_GRID_ROW_CLASS,
  HealthCell,
  HourContext,
  monitorTimes,
} from "./service-status-grid"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { AppStatusBadge } from "./status-badges"

const DEPLOY_VIEW_MODE = {
  GRID: "grid",
  TABLE: "table",
} as const
type DeployViewMode = (typeof DEPLOY_VIEW_MODE)[keyof typeof DEPLOY_VIEW_MODE]

const EVENT_LEVEL_VARIANT = {
  info: "outline",
  warn: "warning-light",
  error: "destructive-light",
} as const

const CARD_ORDER = {
  DEFAULT: "default",
  TRAFFIC: "traffic",
  AVAILABILITY: "availability",
} as const
type CardOrder = (typeof CARD_ORDER)[keyof typeof CARD_ORDER]

/** Link a running task to its live pipeline and completed deployments to the historical record. */
function LastActivity({ app }: { app: SubAppSummary }) {
  const last = app.lastDeployment
  const running = last?.status === DEPLOYMENT_STATUS.RUNNING
  const active = app.activeBuildPhase || running
  if (!last && !active) return null
  return (
    <Link
      to={
        app.activeBuildPhase
          ? `/apps/${app.id}/versions?tab=${VERSION_TAB.RELEASES}`
          : `/apps/${app.id}/versions?tab=${VERSION_TAB.HISTORY}`
      }
      className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground tabular-nums transition-colors hover:text-foreground hover:underline focus-visible:outline-ring"
    >
      {active ? (
        <Spinner aria-hidden className="motion-reduce:animate-none" />
      ) : (
        <HistoryIcon aria-hidden className="size-3.5 shrink-0" />
      )}
      <span className="truncate">
        {running && last.phase
          ? STEP_LABEL[last.phase]
          : app.activeBuildPhase
            ? phaseLabels[app.activeBuildPhase]
            : last &&
              `#${last.number} ${DEPLOYMENT_STATUS_META[last.status].label} · ${formatRelative(last.createdAt)}`}
      </span>
    </Link>
  )
}

/** 渲染外部或站内打开按钮。 */
function OpenAppButton({
  url,
  size = "sm",
  label = "打开",
  onClick,
}: {
  url: string
  size?: "xs" | "sm"
  label?: string
  onClick?: () => void
}) {
  const isExternal = /^https?:\/\//.test(url)
  if (isExternal) {
    return (
      <Button
        size={size}
        nativeButton={false}
        render={
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClick}
          />
        }
      >
        {label}
        <ExternalLinkIcon aria-hidden="true" />
      </Button>
    )
  }
  return (
    <Button
      size={size}
      nativeButton={false}
      render={<Link to={url} onClick={onClick} />}
    >
      {label}
      <ArrowUpRightIcon aria-hidden="true" />
    </Button>
  )
}

/** 加载态骨架卡片网格。 */
function DeploymentsSkeletonGrid() {
  return (
    <div
      role="status"
      aria-label="正在加载部署列表"
      className="grid grid-cols-1 gap-4 @3xl:grid-cols-2"
    >
      {Array.from({ length: 3 }, (_, index) => (
        <Card key={index}>
          <CardHeader>
            <div className="flex items-start gap-3">
              <Skeleton className="size-10 shrink-0 rounded-md" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-3.5 w-36" />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Skeleton className="h-5 w-32" />
          </CardContent>
          <CardFooter className="justify-between gap-2">
            <Skeleton className="h-7 w-16" />
            <Skeleton className="h-7 w-16" />
          </CardFooter>
        </Card>
      ))}
    </div>
  )
}

/** 应用列吸收剩余宽度，指标列为排序按钮预留空间。 */
function createColumns({
  domain,
  pendingId,
  onInspect,
  onToggleStopped,
}: {
  domain: string
  pendingId: string | null
  onInspect: (id: string) => void
  onToggleStopped: (app: SubAppSummary, stopped: boolean) => void
}): RecordColumn<SubAppSummary>[] {
  return [
    {
      id: "name",
      accessorKey: "name",
      header: "应用",
      /** 让表格与卡片共用应用标识。 */
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <IconTile size="sm" variant="outline" aria-hidden="true">
            <AppIcon app={row.original} />
          </IconTile>
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-1">
              <Link
                to={"/apps/" + row.original.id}
                className="truncate text-left font-medium text-foreground transition-colors hover:underline"
              >
                {row.original.name}
              </Link>
              <AppSummaryHelp app={row.original} />
            </div>
            <span className="truncate text-xs text-muted-foreground">
              {domain ? `${row.original.slug}.${domain}` : row.original.slug}
            </span>
          </div>
        </div>
      ),
      size: 216,
      meta: { fillWidth: true },
      enableSorting: true,
    },
    {
      id: "status",
      accessorKey: "status",
      header: "状态",
      cell: ({ row }) => <AppStatusBadge status={row.original.status} />,
      size: 88,
    },
    {
      id: "live",
      header: "线上版本",
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col items-start gap-0.5 tabular-nums">
          <span
            className="max-w-full truncate"
            title={row.original.liveVersion}
          >
            {row.original.liveRelease ? row.original.liveVersion : "—"}
          </span>
          {row.original.pendingRelease > 0 && (
            <Badge variant="info-light" className="max-w-full">
              <span className="truncate" title={row.original.pendingVersion}>
                {row.original.pendingVersion}
              </span>
              待部署
            </Badge>
          )}
        </div>
      ),
      size: 112,
    },
    {
      id: "availability",
      accessorKey: "availability",
      header: "24 小时可用率",
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatPercent(row.original.availability)}
        </span>
      ),
      size: 136,
      enableSorting: true,
    },
    {
      id: "requests24h",
      accessorKey: "requests24h",
      header: "24 小时请求",
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatCount(row.original.requests24h)}
        </span>
      ),
      size: 124,
      enableSorting: true,
    },
    {
      id: "lastDeployment",
      header: "最近部署",
      cell: ({ row }) => <LastActivity app={row.original} />,
      size: 164,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">操作</span>,
      cell: ({ row }) => {
        const app = row.original
        const isStopped = app.status === SUB_APP_STATUS.STOPPED
        const canToggle = app.liveRelease > 0
        return (
          <div className="flex items-center justify-end gap-1.5">
            {canToggle && (
              <Switch
                size="sm"
                aria-label={`启停 ${app.name}`}
                checked={!isStopped}
                disabled={pendingId !== null}
                onCheckedChange={(checked) => onToggleStopped(app, !checked)}
              />
            )}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => onInspect(app.id)}
            >
              详情
            </Button>
            <Button
              size="xs"
              variant="ghost"
              nativeButton={false}
              render={<Link to={`/apps/${app.id}`} />}
            >
              管理
              <ArrowUpRightIcon aria-hidden="true" />
            </Button>
          </div>
        )
      },
      size: 160,
    },
  ]
}

/** 卡片和表格在固定工具栏下方交叉淡入淡出，排序只淡入当前内容。 */
export function DeploymentsView({
  monitor,
  filters,
  items,
  totalCount,
  domain,
  loading,
  query,
  onQueryChange,
  hasFilterReset,
  onResetFilter,
  onCreateOpen,
  onReload,
}: {
  monitor: AppMonitor | null
  filters: ReactNode
  items: SubAppSummary[]
  totalCount: number
  domain: string
  loading: boolean
  query: string
  onQueryChange: (value: string) => void
  hasFilterReset: boolean
  onResetFilter: () => void
  onCreateOpen: () => void
  onReload: () => Promise<void>
}) {
  const [hour, setHour] = useState<number | null>(null)
  const [order, setOrder] = useState<CardOrder>(CARD_ORDER.DEFAULT)
  const times = monitor ? monitorTimes(monitor.generatedAt) : []
  const ranges = times
    .slice(0, 24)
    .map((start, index) => start + " – " + times[index + 1])
  const cards = useMemo(() => {
    if (order === CARD_ORDER.TRAFFIC)
      return [...items].sort((a, b) => b.requests24h - a.requests24h)
    if (order === CARD_ORDER.AVAILABILITY)
      return [...items].sort(
        (a, b) => (a.availability ?? Infinity) - (b.availability ?? Infinity)
      )
    return items
  }, [order, items])
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [viewMode, setViewMode] = useState<DeployViewMode>(
    DEPLOY_VIEW_MODE.GRID
  )
  // 视图切换由 ViewModeTransition 处理，避免在同一内容上叠加两次淡入。
  const results = useViewMotion(order, loading)
  const [inspectedId, setInspectedId] = useState<string | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)

  useEffect(() => {
    /** 按下 `/` 键快速聚焦部署搜索框。 */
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

  /** 直接启停已部署应用，并提供可撤销提示。 */
  async function handleToggleStopped(app: SubAppSummary, stopped: boolean) {
    setPendingId(app.id)
    try {
      await subAppsApi.setStopped(app.id, stopped)
      await onReload()
      toast.success(stopped ? `已停用 ${app.name}` : `已启动 ${app.name}`, {
        action: {
          label: "撤销",
          onClick: () => void handleToggleStopped(app, !stopped),
        },
      })
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "操作失败，请重试")
    } finally {
      setPendingId(null)
    }
  }

  const columns = useMemo(
    () =>
      createColumns({
        domain,
        pendingId,
        onInspect: setInspectedId,
        onToggleStopped: (app, stopped) =>
          void handleToggleStopped(app, stopped),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [domain, pendingId]
  )

  const inspectedApp = useMemo(
    () => items.find((item) => item.id === inspectedId) ?? null,
    [items, inspectedId]
  )

  const emptyNode =
    totalCount === 0 ? (
      <EmptyState
        title="还没有应用"
        icon={BlocksIcon}
        action="新建应用"
        onAction={onCreateOpen}
      />
    ) : (
      <EmptyState
        title="当前分类下没有匹配的应用"
        icon={BlocksIcon}
        action={hasFilterReset ? "查看全部应用" : undefined}
        onAction={onResetFilter}
      />
    )

  return (
    <>
      {/* 工具栏在滚动区和过渡区之外，窄屏只让筛选与排序换行。 */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 pb-1 sm:px-4 @min-[62rem]:flex-nowrap">
        <InputGroup className="mr-auto max-w-72 flex-1">
          <InputGroupInput
            ref={searchInputRef}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.stopPropagation()
                onQueryChange("")
              }
            }}
            placeholder="搜索名称或子域名"
            aria-label="搜索应用"
          />
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupAddon align="inline-end">
            {query ? (
              <InputGroupButton
                type="button"
                size="icon-xs"
                aria-label="清空搜索"
                onClick={() => onQueryChange("")}
              >
                <XIcon aria-hidden="true" />
              </InputGroupButton>
            ) : (
              <Kbd>/</Kbd>
            )}
          </InputGroupAddon>
        </InputGroup>
        <div className="order-last flex w-full min-w-0 flex-wrap items-center gap-3 @min-[62rem]:order-none @min-[62rem]:w-auto">
          {viewMode === DEPLOY_VIEW_MODE.GRID && totalCount > 1 && (
            <SegmentedSwitch<CardOrder>
              aria-label="应用排序"
              className="@max-[62rem]:order-last"
              value={order}
              onValueChange={(next) => {
                if (next) setOrder(next)
              }}
            >
              <SegmentedSwitchItem value={CARD_ORDER.DEFAULT}>
                默认
              </SegmentedSwitchItem>
              <SegmentedSwitchItem value={CARD_ORDER.TRAFFIC}>
                请求量 ↓
              </SegmentedSwitchItem>
              <SegmentedSwitchItem value={CARD_ORDER.AVAILABILITY}>
                可用率 ↑
              </SegmentedSwitchItem>
            </SegmentedSwitch>
          )}
          {filters}
        </div>
        <ViewModeSwitch<DeployViewMode>
          aria-label="切换视图"
          value={viewMode}
          onValueChange={setViewMode}
          options={[
            {
              value: DEPLOY_VIEW_MODE.GRID,
              label: "卡片视图",
              icon: <LayoutGridIcon aria-hidden="true" />,
            },
            {
              value: DEPLOY_VIEW_MODE.TABLE,
              label: "表格视图",
              icon: <TableIcon aria-hidden="true" />,
            },
          ]}
        />
      </div>
      <ViewModeTransition value={viewMode} ref={results}>
        {viewMode === DEPLOY_VIEW_MODE.TABLE ? (
          <RecordsGrid
            flat
            bodyRowClassName={APP_GRID_ROW_CLASS}
            records={items}
            columns={columns}
            loading={loading}
            empty={emptyNode}
          />
        ) : (
          <div className="@container min-h-0 min-w-0 flex-1 overflow-auto px-3 pt-3 pb-6 sm:px-4">
            {loading ? (
              <DeploymentsSkeletonGrid />
            ) : items.length === 0 ? (
              emptyNode
            ) : (
              <HourContext.Provider value={{ hour, setHour, ranges }}>
                <div
                  className={cn(
                    "grid grid-cols-1 gap-4 @3xl:grid-cols-2",
                    cards.length >= 3 && "@6xl:grid-cols-3"
                  )}
                >
                  {cards.map((app) => {
                    const isStopped = app.status === SUB_APP_STATUS.STOPPED
                    const canToggle = app.liveRelease > 0
                    const isPending = pendingId === app.id
                    const hostLabel = domain
                      ? `${app.slug}.${domain}`
                      : app.slug
                    const deploying =
                      app.lastDeployment?.status === DEPLOYMENT_STATUS.RUNNING

                    return (
                      <Card
                        key={app.id}
                        className="min-w-0 transition-colors focus-within:ring-primary/40 hover:ring-primary/40"
                      >
                        <CardHeader>
                          <div className="flex min-w-0 items-start gap-3">
                            <IconTile variant="outline" aria-hidden="true">
                              <AppIcon app={app} />
                            </IconTile>
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                              <div className="flex min-w-0 items-center gap-2">
                                <CardTitle className="truncate">
                                  <Link
                                    to={"/apps/" + app.id}
                                    className="block max-w-full truncate text-left transition-colors hover:underline focus-visible:outline-ring"
                                  >
                                    {app.name}
                                  </Link>
                                </CardTitle>
                                <AppSummaryHelp app={app} />
                                <AppStatusBadge status={app.status} />
                              </div>
                              <CardDescription
                                className="truncate text-xs"
                                title={app.statusDetail || hostLabel}
                              >
                                {app.statusDetail || hostLabel}
                              </CardDescription>
                            </div>
                          </div>
                          {canToggle && (
                            <CardAction>
                              <Button
                                type="button"
                                size="sm"
                                variant={isStopped ? "outline" : "ghost"}
                                aria-label={`${isStopped ? "启动" : "停用"} ${app.name}`}
                                disabled={pendingId !== null}
                                onClick={() =>
                                  void handleToggleStopped(app, !isStopped)
                                }
                              >
                                {isPending && <Spinner />}
                                {isStopped ? "启动" : "停用"}
                              </Button>
                            </CardAction>
                          )}
                        </CardHeader>

                        <CardContent className="grid min-w-0 gap-4">
                          <div className="grid min-w-0 gap-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                              <span className="inline-flex items-center gap-1.5">
                                <ActivityIcon aria-hidden className="size-4" />
                                {hour === null
                                  ? "24h 可用率"
                                  : ranges[hour] + " 通过"}
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                <ChartNoAxesColumnIcon
                                  className="size-4"
                                  aria-hidden
                                />
                                24h 请求{" "}
                                <strong className="font-medium text-foreground">
                                  {formatCount(app.requests24h)}
                                </strong>
                              </span>
                            </div>
                            {monitor && (
                              <HealthCell
                                service={{
                                  app,
                                  buckets: monitor.hours[app.id],
                                  availability: app.availability,
                                }}
                              />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex flex-wrap items-center gap-2">
                              {app.liveRelease > 0 && (
                                <Badge variant="outline">
                                  {app.liveVersion}
                                </Badge>
                              )}
                              {app.pendingRelease > 0 && !deploying && (
                                <Badge variant="info-light">
                                  {app.pendingVersion} 待部署
                                </Badge>
                              )}
                            </div>
                            <LastActivity app={app} />
                          </div>
                        </CardContent>
                        <CardFooter className="mt-auto flex-wrap justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setInspectedId(app.id)}
                            >
                              <PanelRightOpenIcon aria-hidden="true" />
                              快览
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              nativeButton={false}
                              render={
                                <Link to={"/apps/" + app.id + "/events"} />
                              }
                            >
                              <TerminalIcon aria-hidden="true" />
                              日志
                            </Button>
                            {canToggle && (
                              <Button
                                size="sm"
                                variant="ghost"
                                nativeButton={false}
                                render={
                                  <Link
                                    to={`/apps/${app.id}/versions?tab=${VERSION_TAB.RELEASES}`}
                                  />
                                }
                              >
                                <Settings2Icon aria-hidden="true" />
                                部署
                              </Button>
                            )}{" "}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {app.liveRelease === 0 ? (
                              <Button
                                size="sm"
                                nativeButton={false}
                                render={<Link to={`/apps/${app.id}`} />}
                              >
                                <RocketIcon aria-hidden="true" />
                                {app.activeBuildPhase ? "查看进度" : "去部署"}
                              </Button>
                            ) : isStopped ? null : app.url ? (
                              <OpenAppButton url={app.url} />
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                nativeButton={false}
                                render={<Link to={`/apps/${app.id}`} />}
                              >
                                查看
                                <ArrowUpRightIcon aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        </CardFooter>
                      </Card>
                    )
                  })}
                </div>
              </HourContext.Provider>
            )}
          </div>
        )}
      </ViewModeTransition>

      <DeploymentInspectorSheet
        app={inspectedApp}
        domain={domain}
        pending={pendingId !== null}
        onClose={() => setInspectedId(null)}
        onToggleStopped={(app, stopped) =>
          void handleToggleStopped(app, stopped)
        }
      />
    </>
  )
}

/** 部署详情悬浮抽屉：实时拉取健康检查、容器状态与近期事件，支持快捷启停与跳转。 */
function DeploymentInspectorSheet({
  app,
  domain,
  pending,
  onClose,
  onToggleStopped,
}: {
  app: SubAppSummary | null
  domain: string
  pending: boolean
  onClose: () => void
  onToggleStopped: (app: SubAppSummary, stopped: boolean) => void
}) {
  if (!app) {
    return (
      <FloatingSheet open={false} onOpenChange={() => undefined}>
        <span />
      </FloatingSheet>
    )
  }

  return (
    <DeploymentInspectorBody
      app={app}
      domain={domain}
      pending={pending}
      onClose={onClose}
      onToggleStopped={onToggleStopped}
    />
  )
}

/** 已选中部署时的抽屉内容，独立挂载以按需触发健康检查请求。 */
function DeploymentInspectorBody({
  app,
  domain,
  pending,
  onClose,
  onToggleStopped,
}: {
  app: SubAppSummary
  domain: string
  pending: boolean
  onClose: () => void
  onToggleStopped: (app: SubAppSummary, stopped: boolean) => void
}) {
  const health = useResource(
    (signal) =>
      app.liveRelease > 0
        ? subAppsApi.health(app.id, signal)
        : Promise.resolve(null),
    [app.id, app.liveRelease, app.status]
  )

  const isRunning = app.status === SUB_APP_STATUS.RUNNING
  const isStopped = app.status === SUB_APP_STATUS.STOPPED
  const hostLabel = domain ? `${app.slug}.${domain}` : app.slug

  return (
    <FloatingSheet open onOpenChange={(open) => !open && onClose()}>
      <SheetHeader className="border-b">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <IconTile
              size="lg"
              variant={isRunning ? "frame" : "outline"}
              className={
                isRunning ? "text-foreground" : "text-muted-foreground"
              }
              aria-hidden="true"
            >
              <AppIcon app={app} />
            </IconTile>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle>{app.name}</SheetTitle>
                <AppSummaryHelp app={app} />
                <AppStatusBadge status={app.status} />
              </div>
              <SheetDescription>
                {app.statusDetail || hostLabel}
              </SheetDescription>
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

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
        {app.liveRelease > 0 && (
          <Card size="sm">
            <CardHeader>
              <CardTitle>运行控制</CardTitle>
              <CardDescription className="text-xs">
                {isStopped ? "已停用" : "停用后保留配置和数据"}
              </CardDescription>
              <CardAction>
                <Switch
                  aria-label={`启停 ${app.name}`}
                  checked={!isStopped}
                  disabled={pending}
                  onCheckedChange={(checked) => onToggleStopped(app, !checked)}
                />
              </CardAction>
            </CardHeader>
          </Card>
        )}

        <Card size="sm">
          <CardHeader>
            <CardTitle>部署信息</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted-foreground">域名 / 标识</dt>
              <dd className="truncate font-mono text-xs">{hostLabel}</dd>
              <dt className="text-muted-foreground">线上版本</dt>
              <dd className="tabular-nums">
                {app.liveRelease ? app.liveVersion : "未部署"}
              </dd>
              {app.lastDeployment && (
                <>
                  <dt className="text-muted-foreground">最近部署</dt>
                  <dd className="text-muted-foreground tabular-nums">
                    #{app.lastDeployment.number}{" "}
                    {DEPLOYMENT_STATUS_META[app.lastDeployment.status].label} ·{" "}
                    {formatRelative(app.lastDeployment.createdAt)}
                  </dd>
                </>
              )}
              {health.data && (
                <>
                  <dt className="text-muted-foreground">容器实例</dt>
                  <dd>
                    {health.data.instance === INSTANCE_STATE.RUNNING ? (
                      <Badge variant="success-light">运行中</Badge>
                    ) : health.data.instance === INSTANCE_STATE.SLEEPING ? (
                      <Badge variant="secondary">休眠中</Badge>
                    ) : (
                      "—"
                    )}
                  </dd>
                </>
              )}
            </dl>
          </CardContent>
        </Card>

        {app.liveRelease > 0 && (
          <>
            {health.error && !health.data ? (
              <RegionError
                message={health.error}
                onRetry={() => void health.reload()}
              />
            ) : health.loading && !health.data ? (
              <Card size="sm">
                <CardHeader>
                  <CardTitle>健康与流量</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <Skeleton className="h-6 w-full" />
                  <Skeleton className="h-12 w-full" />
                </CardContent>
              </Card>
            ) : health.data ? (
              <>
                <Card size="sm">
                  <CardHeader>
                    <CardTitle>健康检查</CardTitle>
                    <CardAction className="text-xs text-muted-foreground tabular-nums">
                      24h 可用率 {formatPercent(health.data.availability)}
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    {health.data.checks.length > 0 ? (
                      <ol
                        className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-1"
                        aria-label="最近 24 次健康检查"
                      >
                        {Array.from({ length: 24 }, (_, index) => {
                          const recent = health.data!.checks.slice(-24)
                          const offset = 24 - recent.length
                          const check =
                            index >= offset ? recent[index - offset] : null
                          if (!check) {
                            return (
                              <li
                                key={`empty-${index}`}
                                aria-hidden="true"
                                className="h-5 rounded-xs bg-muted"
                              />
                            )
                          }
                          return (
                            <li
                              key={check.checkedAt}
                              title={`${formatDateTime(check.checkedAt)} · ${check.detail}`}
                              className={cn(
                                "h-5 rounded-xs",
                                check.ok ? "bg-success" : "bg-destructive"
                              )}
                            >
                              <span className="sr-only">
                                {formatDateTime(check.checkedAt)}{" "}
                                {check.ok ? "通过" : "失败"}
                              </span>
                            </li>
                          )
                        })}
                      </ol>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        暂无健康检查记录
                      </span>
                    )}

                    <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-muted-foreground">24h 请求</span>
                        <span className="text-sm font-medium text-foreground">
                          {formatCount(health.data.requests)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-muted-foreground">5xx 错误</span>
                        <span className="text-sm font-medium text-foreground">
                          {formatPercent(health.data.errorRate)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-muted-foreground">平均延迟</span>
                        <span className="text-sm font-medium text-foreground">
                          {health.data.avgLatencyMs == null
                            ? "—"
                            : `${Math.round(health.data.avgLatencyMs)} ms`}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {health.data.events.length > 0 && (
                  <Card size="sm">
                    <CardHeader>
                      <CardTitle>近期事件</CardTitle>
                      <CardAction>
                        <Button
                          size="xs"
                          variant="ghost"
                          nativeButton={false}
                          render={
                            <Link
                              to={`/apps/${app.id}/events`}
                              onClick={onClose}
                            />
                          }
                        >
                          查看日志
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent>
                      <ul className="flex flex-col divide-y">
                        {health.data.events.slice(0, 4).map((event) => (
                          <li
                            key={event.id}
                            className="flex items-start gap-2 py-2 text-xs"
                          >
                            <Badge variant={EVENT_LEVEL_VARIANT[event.level]}>
                              {EVENT_KIND_LABEL[event.kind]}
                            </Badge>
                            <span className="line-clamp-2 min-w-0 flex-1 text-foreground">
                              {stripAnsi(event.message)}
                            </span>
                            <time
                              dateTime={event.createdAt}
                              className="shrink-0 text-muted-foreground tabular-nums"
                            >
                              {formatRelative(event.createdAt)}
                            </time>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                )}
              </>
            ) : null}
          </>
        )}
      </div>

      <FloatingSheetFooter className="justify-between">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link to={`/apps/${app.id}/versions`} onClick={onClose} />}
          >
            <HistoryIcon aria-hidden="true" />
            版本
          </Button>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link to={`/apps/${app.id}`} onClick={onClose} />}
          >
            <Settings2Icon aria-hidden="true" />
            管理页
          </Button>
        </div>

        <div className="flex items-center gap-2">
          {app.liveRelease === 0 ? (
            <Button
              size="sm"
              nativeButton={false}
              render={<Link to={`/apps/${app.id}`} onClick={onClose} />}
            >
              <RocketIcon aria-hidden="true" />
              去部署
            </Button>
          ) : isStopped ? (
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() => onToggleStopped(app, false)}
            >
              启动
            </Button>
          ) : app.url ? (
            <OpenAppButton url={app.url} onClick={onClose} />
          ) : null}
        </div>
      </FloatingSheetFooter>
    </FloatingSheet>
  )
}
