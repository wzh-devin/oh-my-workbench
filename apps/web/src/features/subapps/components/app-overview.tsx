import { useEffect, useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  RefreshCwIcon,
  RocketIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react"
import { cn } from "cn"

import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"

import { subAppsApi } from "../api/subapps-api"
import {
  APP_STATUS_META,
  EVENT_KIND_LABEL,
  formatRelative,
  manifestLabel,
  stripAnsi,
} from "../model/format"
import {
  DEPLOYMENT_STATUS,
  EVENT_LEVEL,
  INSTANCE_STATE,
  SUB_APP_STATUS,
  VERSION_TAB,
  type Resources,
  type SubAppDetail,
  type SubAppEvent,
  type SubAppHealth,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"

import { ServiceMonitor } from "./service-monitor"
import { SourcePanel } from "./source-panel"
import { RegionError } from "./region-error"
import { AppSummaryHelp } from "./app-icon"
import { AppStatusBadge } from "./status-badges"

const preciseClock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})

const LEVEL_VARIANT = {
  [EVENT_LEVEL.INFO]: "outline",
  [EVENT_LEVEL.WARN]: "warning-light",
  [EVENT_LEVEL.ERROR]: "destructive-light",
} as const

const LEVEL_DOT = {
  [EVENT_LEVEL.INFO]: "bg-muted-foreground/50",
  [EVENT_LEVEL.WARN]: "bg-warning",
  [EVENT_LEVEL.ERROR]: "bg-destructive",
} as const

/** 格式化容器资源配额摘要。 */
function formatResources(resources?: Resources): string | null {
  if (!resources) return null
  const parts: string[] = []
  if (resources.memoryMiB) parts.push(`${resources.memoryMiB} MiB`)
  if (resources.cpuMilli) parts.push(`${resources.cpuMilli} mCPU`)
  if (resources.idleMinutes) parts.push(`闲置 ${resources.idleMinutes}m 休眠`)
  return parts.length > 0 ? parts.join(" · ") : null
}

/** 监控数据单独加载，保留可操作的服务入口和部署信息。 */
function OverviewSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载应用监控"
      className="flex flex-col gap-4"
    >
      <Skeleton className="h-96 w-full" />
    </div>
  )
}

/** 把服务状态和入口并排展示，详情从状态徽标打开。 */
function ServiceHeader({
  generatedAt,
  loading,
  onRefresh,
}: {
  generatedAt?: string
  loading: boolean
  onRefresh: () => void
}) {
  const { app } = useAppContext()
  const status = APP_STATUS_META[app.status]
  const showDetail =
    app.statusDetail && (app.status !== SUB_APP_STATUS.SLEEPING || !app.url)
  const manifest = app.liveManifest
  const entry =
    app.url || manifest?.navigation?.path || manifest?.components.web?.entry

  /** 保留可选取的地址，剪贴板不可用时可手动复制。 */
  const copyEntry = async (address: string) => {
    try {
      await navigator.clipboard.writeText(address)
      toast.success("已复制入口地址")
    } catch {
      toast.error("复制失败，请手动复制")
    }
  }

  return (
    <header className="flex min-w-0 flex-wrap items-center gap-2">
      <h1 className="sr-only">{app.name} · 服务概览</h1>
      <div className="flex min-w-0 flex-1 basis-52 items-center gap-2">
        <div className="shrink-0" aria-live="polite">
          {showDetail ? (
            <Popover>
              <Badge
                variant={status.variant}
                render={<PopoverTrigger type="button" />}
                className="cursor-pointer"
                aria-label={`${status.label}，查看状态详情`}
              >
                {status.label}
                <ChevronDownIcon aria-hidden="true" />
              </Badge>
              <PopoverContent
                align="start"
                className="max-w-[calc(100vw-2rem)]"
              >
                <PopoverTitle className="wrap-anywhere">
                  {app.statusDetail}
                </PopoverTitle>
                {app.lastCheckedAt && (
                  <PopoverDescription className="text-xs tabular-nums">
                    最近检查{" "}
                    <time dateTime={app.lastCheckedAt}>
                      {formatDateTime(app.lastCheckedAt)}
                    </time>
                  </PopoverDescription>
                )}
              </PopoverContent>
            </Popover>
          ) : (
            <AppStatusBadge status={app.status} />
          )}
        </div>
        {entry && (
          <div className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            <span title={entry} className="truncate select-all">
              {entry}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="复制入口地址"
              onClick={() => void copyEntry(entry)}
            >
              <CopyIcon aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {generatedAt && (
          <time
            className="mr-auto hidden text-xs text-muted-foreground tabular-nums @sm:block @2xl:mr-0"
            dateTime={generatedAt}
            title={formatDateTime(generatedAt)}
          >
            更新于 {preciseClock.format(new Date(generatedAt))}
          </time>
        )}
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          disabled={loading}
          onClick={onRefresh}
          aria-label="刷新服务状态"
          title="刷新服务状态"
        >
          <RefreshCwIcon
            aria-hidden="true"
            className={cn(loading && "animate-spin motion-reduce:animate-none")}
          />
        </Button>
        <Button
          size="sm"
          nativeButton={false}
          render={
            <Link
              to={"/apps/" + app.id + "/versions?tab=" + VERSION_TAB.RELEASES}
            />
          }
        >
          <RocketIcon aria-hidden="true" />
          {app.pendingRelease ? "发布 " + app.pendingVersion : "发布新版本"}
        </Button>
      </div>
    </header>
  )
}

/** 集中展示线上版本与运行配置，待发布版本链接到制品列表。 */
function DeploymentCard({
  app,
  data,
}: {
  app: SubAppDetail
  data: SubAppHealth | null
}) {
  const manifest = app.liveManifest
  const resources = formatResources(manifest?.resources)
  const versions = `/apps/${app.id}/versions?tab=`
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <CardTitle>当前部署</CardTitle>
          <AppSummaryHelp app={app} />
        </div>
        <Button
          size="sm"
          variant="ghost"
          nativeButton={false}
          render={<Link to={versions + VERSION_TAB.HISTORY} />}
        >
          部署记录 <ChevronRightIcon aria-hidden="true" />
        </Button>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 text-sm tabular-nums [&_dd]:text-right [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground">
          <dt>线上版本</dt>
          <dd className="font-medium">{app.liveVersion}</dd>
          {manifest && (
            <>
              <dt>运行方式</dt>
              <dd>
                {manifestLabel(manifest)}
                {manifest.components.web?.spaFallback && " · SPA"}
              </dd>
            </>
          )}
          {data?.instance === INSTANCE_STATE.RUNNING && (
            <>
              <dt>容器状态</dt>
              <dd>
                {data.instanceSince
                  ? `${formatRelative(data.instanceSince)}启动`
                  : "运行中"}
              </dd>
            </>
          )}
          {resources && (
            <>
              <dt>资源配置</dt>
              <dd>{resources}</dd>
            </>
          )}
          <dt>创建时间</dt>
          <dd>{formatDateTime(app.createdAt)}</dd>
        </dl>
      </CardContent>
      {app.pendingRelease > 0 && (
        <CardFooter className="flex-wrap justify-between gap-2">
          <Badge variant="info-light">{app.pendingVersion} 待发布</Badge>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link to={versions + VERSION_TAB.RELEASES} />}
          >
            配置发布
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

/** 近期事件可筛选异常，由手风琴组件管理单条展开和键盘导航。 */
function RecentEventsCard({
  appId,
  events,
}: {
  appId: string
  events: SubAppEvent[]
}) {
  const [onlyIssues, setOnlyIssues] = useState(false)

  const issues = events.filter((item) => item.level !== EVENT_LEVEL.INFO)
  const visibleEvents = onlyIssues ? issues : events

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>近期事件</CardTitle>
        <div className="flex items-center gap-1">
          {(issues.length > 0 || onlyIssues) && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-pressed={onlyIssues}
              onClick={() => setOnlyIssues((prev) => !prev)}
            >
              {onlyIssues ? "清除筛选" : `仅看异常 (${issues.length})`}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            nativeButton={false}
            render={<Link to={`/apps/${appId}/events`} />}
          >
            查看日志 <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        {visibleEvents.length === 0 ? (
          <div className="flex min-h-40 flex-1 items-center justify-center text-sm text-muted-foreground">
            {onlyIssues ? "近期没有异常事件" : "暂无近期事件"}
          </div>
        ) : (
          <Accordion>
            {visibleEvents.map((event) => (
              <AccordionItem key={event.id} value={event.id}>
                <AccordionTrigger
                  type="button"
                  className="min-w-0 items-start gap-2 font-normal hover:no-underline"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-1.5 size-1.5 shrink-0 rounded-full",
                      LEVEL_DOT[event.level]
                    )}
                  />
                  <span className="line-clamp-1 min-w-0 flex-1 wrap-anywhere group-aria-expanded/accordion-trigger:line-clamp-none">
                    <span className="sr-only">
                      {event.level === EVENT_LEVEL.ERROR
                        ? "错误 "
                        : event.level === EVENT_LEVEL.WARN
                          ? "警告 "
                          : ""}
                    </span>
                    {stripAnsi(event.message)}
                  </span>
                  <time
                    dateTime={event.createdAt}
                    className="shrink-0 text-xs text-muted-foreground tabular-nums transition-colors group-hover/accordion-trigger:text-foreground"
                  >
                    {formatRelative(event.createdAt)}
                  </time>
                </AccordionTrigger>
                <AccordionContent
                  render={
                    <div className="[--radix-accordion-content-height:var(--accordion-panel-height)] motion-reduce:animate-none!" />
                  }
                >
                  <div className="flex flex-wrap items-center gap-2 ps-4 text-xs text-muted-foreground">
                    <Badge variant={LEVEL_VARIANT[event.level]}>
                      {EVENT_KIND_LABEL[event.kind]}
                    </Badge>
                    <time dateTime={event.createdAt} className="tabular-nums">
                      {formatDateTime(event.createdAt)}
                    </time>
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        )}
      </CardContent>
    </Card>
  )
}

/** 根据发布状态提供下一步操作，部署失败时保留历史记录入口。 */
export function AppOverview() {
  const { app, pickRelease, reload: reloadApp } = useAppContext()
  const { data, error, loading, reload } = useResource(
    (signal) => subAppsApi.health(app.id, signal),
    [app.id, app.liveDeploymentId, app.status]
  )

  // Refresh the route and its history together so an old failure is not shown after recovery.
  useEffect(() => {
    if (!app.liveRelease || loading) return
    const timer = window.setInterval(() => {
      if (!document.hidden) void Promise.all([reloadApp(), reload()])
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [app.liveRelease, loading, reloadApp, reload])

  const failed = app.lastDeployment?.status === DEPLOYMENT_STATUS.FAILED
  const historyUrl = `/apps/${app.id}/versions?tab=${VERSION_TAB.HISTORY}`

  if (!app.liveRelease && app.buildEnabled) {
    return (
      <div className="flex flex-col gap-4">
        <SourcePanel key={app.id} />
        <div className="flex flex-wrap gap-2">
          <Button
            nativeButton={false}
            variant="outline"
            render={
              <Link
                to={`/apps/${app.id}/versions?tab=${VERSION_TAB.RELEASES}`}
              />
            }
          >
            可部署版本
          </Button>
          {failed && (
            <Button
              nativeButton={false}
              variant="outline"
              render={<Link to={historyUrl} />}
            >
              查看失败原因
            </Button>
          )}
          {!app.systemSource && (
            <Button type="button" variant="outline" onClick={pickRelease}>
              {app.catalogReleaseId ? "配置已安装版本" : "上传制品"}
            </Button>
          )}
        </div>
      </div>
    )
  }
  if (!app.liveRelease && app.systemSource) {
    return (
      <Card>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>系统应用构建节点未启用</EmptyTitle>
            <EmptyDescription>
              请检查构建节点和应用授权，已有版本仍可部署。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" onClick={pickRelease}>
              可部署版本
            </Button>
          </EmptyContent>
        </Empty>
      </Card>
    )
  }
  if (!app.liveRelease && failed) {
    return (
      <Card>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlertIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{app.name} 部署失败</EmptyTitle>
            <EmptyDescription>
              部署 #{app.lastDeployment?.number} 未完成，应用尚未上线。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button nativeButton={false} render={<Link to={historyUrl} />}>
              查看失败原因
            </Button>
            <Button type="button" variant="outline" onClick={pickRelease}>
              {app.catalogReleaseId ? "配置部署" : "上传制品"}
            </Button>
          </EmptyContent>
        </Empty>
      </Card>
    )
  }

  if (
    app.liveRelease === 0 &&
    !app.catalogReleaseId &&
    !app.system &&
    app.pendingRelease
  ) {
    return (
      <Card>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <RocketIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>已有待发布版本</EmptyTitle>
            <EmptyDescription>
              在可部署版本中选择要上线的制品。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button
              nativeButton={false}
              render={
                <Link
                  to={`/apps/${app.id}/versions?tab=${VERSION_TAB.RELEASES}`}
                />
              }
            >
              配置发布
            </Button>
            <Button type="button" variant="outline" onClick={pickRelease}>
              上传制品
            </Button>
          </EmptyContent>
        </Empty>
      </Card>
    )
  }

  if (app.liveRelease === 0) {
    return (
      <Card>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <RocketIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>尚未部署</EmptyTitle>
            <EmptyDescription>
              {app.catalogReleaseId
                ? "配置已安装的版本后即可发布。"
                : "上传包含 manifest.json 的 .zip 或 .tar.gz，登记制品并保存配置。"}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" onClick={pickRelease}>
              <UploadIcon aria-hidden="true" />
              {app.catalogReleaseId ? "配置部署" : "上传制品"}
            </Button>
          </EmptyContent>
        </Empty>
      </Card>
    )
  }

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <ServiceHeader
        generatedAt={data?.generatedAt}
        loading={loading}
        onRefresh={() => void Promise.all([reloadApp(), reload()])}
      />

      {app.buildEnabled && app.activeBuildPhase && (
        <SourcePanel key={app.id} onComplete={reload} />
      )}
      {failed && (
        <Alert variant="warning">
          <AlertDescription>
            最近部署 #{app.lastDeployment?.number} 失败，当前版本仍为{" "}
            {app.liveVersion}。
          </AlertDescription>
          <AlertAction>
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link to={historyUrl} />}
            >
              查看失败原因
            </Button>
          </AlertAction>
        </Alert>
      )}

      <div className="flex min-w-0 flex-col gap-4">
        {error && <RegionError message={error} onRetry={() => void reload()} />}
        {!data && loading && <OverviewSkeleton />}
        {data && (
          <ServiceMonitor
            data={data}
            status={app.status}
            healthPath={
              app.liveManifest?.components.api?.healthCheckPath ?? "/"
            }
          />
        )}
      </div>
      <div className="grid min-w-0 gap-4 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <DeploymentCard app={app} data={data} />
        {data ? (
          <RecentEventsCard appId={app.id} events={data.events} />
        ) : (
          loading && <Skeleton className="h-72 w-full" />
        )}
      </div>
    </div>
  )
}
