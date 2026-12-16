import { Link } from "react-router"
import { Bar, BarChart, CartesianGrid, XAxis } from "recharts"
import { RocketIcon, UploadIcon } from "lucide-react"
import { cn } from "cn"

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
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"

import { subAppsApi } from "../api/subapps-api"
import { stripAnsi } from "../model/cicd-store"
import {
  EVENT_KIND_LABEL,
  manifestLabel,
  formatCount,
  formatPercent,
  formatRelative,
} from "../model/format"
import {
  INSTANCE_STATE,
  SUB_APP_RUNTIME,
  type SubAppEvent,
  type TrafficBucket,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { RegionError } from "./region-error"

const TRAFFIC_CONFIG = {
  ok: { label: "正常", color: "var(--success)" },
  errors: { label: "错误", color: "var(--destructive)" },
} satisfies ChartConfig

const HOUR_MS = 3_600_000

/** 以服务端生成时间为准补齐最近 24 小时，没有请求的小时也占一列。 */
function hourlySeries(traffic: TrafficBucket[], generatedAt: string) {
  const byHour = new Map(
    traffic.map((row) => [new Date(row.bucket).getTime(), row])
  )
  const current =
    Math.floor(new Date(generatedAt).getTime() / HOUR_MS) * HOUR_MS
  return Array.from({ length: 24 }, (_, index) => {
    const start = current - (23 - index) * HOUR_MS
    const row = byHour.get(start)
    const errors = row ? row.clientErrors + row.serverErrors : 0
    return {
      label: new Date(start).toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
      ok: row ? row.requests - errors : 0,
      errors,
    }
  })
}

const LEVEL_VARIANT = {
  info: "secondary",
  warn: "warning-light",
  error: "destructive-light",
} as const

/** 一条事件。compact 模式下限制两行显示，避免概览侧栏被长报错撑失衡。 */
export function EventRow({
  event,
  compact = false,
}: {
  event: SubAppEvent
  compact?: boolean
}) {
  const cleanMessage = stripAnsi(event.message)
  return (
    <li className="flex items-start gap-3 py-2.5 text-sm">
      <Badge variant={LEVEL_VARIANT[event.level]}>
        {EVENT_KIND_LABEL[event.kind]}
      </Badge>
      <span
        title={compact ? cleanMessage : undefined}
        className={cn(
          "min-w-0 flex-1 break-words text-foreground",
          compact && "line-clamp-2"
        )}
      >
        {cleanMessage}
      </span>
      <time
        dateTime={event.createdAt}
        title={formatDateTime(event.createdAt)}
        className="shrink-0 text-xs text-muted-foreground tabular-nums"
      >
        {formatRelative(event.createdAt)}
      </time>
    </li>
  )
}

/** 概览：可用率、流量、健康检查、近期事件与运行信息。 */
export function AppOverview() {
  const { app, pickRelease } = useAppContext()
  const { data, error, loading, reload } = useResource(
    (signal) => subAppsApi.health(app.id, signal),
    [app.id, app.liveDeploymentId]
  )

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
              上传包含 manifest.json 的 .zip 或 .tar.gz，填写配置后部署。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" onClick={pickRelease}>
              <UploadIcon aria-hidden="true" />
              上传 release
            </Button>
          </EmptyContent>
        </Empty>
      </Card>
    )
  }

  if (error && !data)
    return <RegionError message={error} onRetry={() => void reload()} />

  const series = data ? hourlySeries(data.traffic, data.generatedAt) : []
  const passing = data?.checks.filter((c) => c.ok).length ?? 0
  const kpis = [
    {
      title: "24 小时可用率",
      value: formatPercent(data?.availability ?? null),
      meta: `${data?.checks.length ?? 0} 次检查中 ${passing} 次通过`,
    },
    {
      title: "24 小时请求",
      value: formatCount(data?.requests ?? 0),
      meta: "经网关转发",
    },
    {
      title: "5xx 错误率",
      value: formatPercent(data?.errorRate ?? null),
      meta: "按服务端错误计",
    },
    {
      title: "平均延迟",
      value:
        data?.avgLatencyMs == null
          ? "—"
          : `${Math.round(data.avgLatencyMs)} ms`,
      meta: `最长 ${data?.maxLatencyMs ?? 0} ms`,
    },
  ]
  const manifest = app.liveManifest

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <Card key={kpi.title} size="sm">
            <CardHeader>
              <CardTitle>{kpi.title}</CardTitle>
            </CardHeader>
            <CardContent>
              {loading && !data ? (
                <Skeleton className="h-10 w-28" />
              ) : (
                <div className="flex flex-col gap-1 tabular-nums">
                  <span className="text-2xl font-semibold tracking-tight">
                    {kpi.value}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {kpi.meta}
                  </span>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>请求</CardTitle>
              <CardAction className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-full bg-success"
                    aria-hidden="true"
                  />
                  正常
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-full bg-destructive"
                    aria-hidden="true"
                  />
                  错误
                </span>
              </CardAction>
            </CardHeader>
            <CardContent>
              {loading && !data ? (
                <Skeleton className="h-48 w-full" />
              ) : (
                <ChartContainer config={TRAFFIC_CONFIG} className="h-48 w-full">
                  <BarChart
                    data={series}
                    accessibilityLayer
                    barCategoryGap="24%"
                  >
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      interval={3}
                    />
                    <ChartTooltip
                      cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                      content={<ChartTooltipContent />}
                    />
                    <Bar
                      dataKey="ok"
                      stackId="a"
                      fill="var(--color-ok)"
                      maxBarSize={18}
                      radius={[0, 0, 2, 2]}
                    />
                    <Bar
                      dataKey="errors"
                      stackId="a"
                      fill="var(--color-errors)"
                      maxBarSize={18}
                      radius={[2, 2, 0, 0]}
                    />
                  </BarChart>
                </ChartContainer>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>健康检查</CardTitle>
              <CardAction className="text-xs text-muted-foreground">
                每分钟一次 · {manifest?.healthCheckPath ?? "/"}
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {loading && !data ? (
                <Skeleton className="h-6 w-full" />
              ) : data && data.checks.length > 0 ? (
                <>
                  <ol
                    className="grid grid-cols-[repeat(48,minmax(0,1fr))] gap-1"
                    aria-label="最近的健康检查"
                  >
                    {Array.from({ length: 48 }, (_, index) => {
                      const offset = 48 - data.checks.length
                      const check =
                        index >= offset ? data.checks[index - offset] : null
                      if (!check) {
                        return (
                          <li
                            key={`empty-${index}`}
                            aria-hidden="true"
                            className="h-6 rounded-xs bg-muted"
                          />
                        )
                      }
                      return (
                        <li
                          key={check.checkedAt}
                          title={`${formatDateTime(check.checkedAt)} · ${check.detail}`}
                          className={cn(
                            "h-6 rounded-xs",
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
                  <span className="text-xs text-muted-foreground">
                    最近 {data.checks.length} 次 · 最新：
                    {data.checks.at(-1)?.detail}
                  </span>
                </>
              ) : (
                <span className="text-sm text-muted-foreground">
                  首次检查将在一分钟内进行
                </span>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>近期事件</CardTitle>
              <CardAction>
                <Button
                  size="xs"
                  variant="ghost"
                  render={<Link to={`/apps/${app.id}/events`} />}
                  nativeButton={false}
                >
                  全部
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              {loading && !data ? (
                <Skeleton className="h-24 w-full" />
              ) : (
                <ul className="flex flex-col divide-y">
                  {data?.events.slice(0, 6).map((event) => (
                    <EventRow key={event.id} event={event} compact />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>运行信息</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">运行档</dt>
                <dd>{manifest ? manifestLabel(manifest) : "—"}</dd>
                <dt className="text-muted-foreground">入口</dt>
                <dd className="truncate">{manifest?.entry ?? "—"}</dd>
                {manifest?.runtime === SUB_APP_RUNTIME.DENO ? (
                  <>
                    <dt className="text-muted-foreground">容器</dt>
                    <dd>
                      {data?.instance === INSTANCE_STATE.RUNNING ? (
                        <Badge variant="success-light">
                          运行中
                          {data.instanceSince &&
                            ` · ${formatRelative(data.instanceSince)}启动`}
                        </Badge>
                      ) : data?.instance === INSTANCE_STATE.SLEEPING ? (
                        <Badge variant="secondary">休眠中，访问时启动</Badge>
                      ) : (
                        "—"
                      )}
                    </dd>
                  </>
                ) : (
                  <>
                    <dt className="text-muted-foreground">前端路由回退</dt>
                    <dd>{manifest?.spaFallback ? "开启" : "关闭"}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">线上版本</dt>
                <dd className="tabular-nums">
                  r{app.liveRelease} · 配置 v{app.liveConfig}
                </dd>
                <dt className="text-muted-foreground">创建于</dt>
                <dd className="tabular-nums">
                  {formatDateTime(app.createdAt)}
                </dd>
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
