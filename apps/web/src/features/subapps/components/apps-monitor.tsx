import { useViewMotion } from "@workbench/ui/use-view-motion"
import { useId, useRef, useState } from "react"
import { Link } from "react-router"
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts"
import {
  BlocksIcon,
  ActivityIcon,
  NetworkIcon,
  CircleCheckIcon,
  CircleXIcon,
  ArrowLeftRightIcon,
  ChartSplineIcon,
  CircleHelpIcon,
  HistoryIcon,
  PackageXIcon,
  RocketIcon,
  TriangleAlertIcon,
} from "lucide-react"

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/reui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { OptionSelect } from "@/components/shared/option-select"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { EmptyState } from "@/features/workbench/components/components"

import { formatCount, formatPercent } from "../model/format"
import {
  APP_SCOPE,
  DEPLOYMENT_STATUS,
  MARKET_PATH,
  SUB_APP_STATUS,
  VERSION_TAB,
  type AppMonitor,
  type SubAppStatus,
} from "../model/types"

import {
  HourContext,
  monitorTimes,
  ServiceStatusGrid,
  type ServiceRow,
} from "./service-status-grid"
import { ServiceTopologyBeam } from "./service-topology-beam"

/** 每个应用只展示优先级最高的一项，明确区分当前故障、交付问题和历史检查。 */
function serviceAction({ app, failures }: ServiceRow) {
  const base = "/apps/" + app.id
  if (app.status === SUB_APP_STATUS.UNHEALTHY)
    return {
      priority: 5,
      icon: TriangleAlertIcon,
      tone: "text-destructive",
      detail: app.statusDetail || "服务不可用",
      label: "查看日志",
      href: base + "/events",
    }
  if (
    app.status === SUB_APP_STATUS.FAILED ||
    app.lastDeployment?.status === DEPLOYMENT_STATUS.FAILED
  )
    return {
      priority: 4,
      icon: PackageXIcon,
      tone: "text-destructive",
      detail: app.lastDeployment
        ? "部署 #" + app.lastDeployment.number + " 失败"
        : "部署失败",
      label: "部署记录",
      href: base + "/versions?tab=" + VERSION_TAB.HISTORY,
    }
  if (app.status === SUB_APP_STATUS.UNKNOWN)
    return {
      priority: 3,
      icon: CircleHelpIcon,
      tone: "text-warning",
      detail: app.statusDetail || "状态待确认",
      label: "检查",
      href: base,
    }
  if (app.pendingRelease || app.status === SUB_APP_STATUS.DRAFT)
    return {
      priority: 2,
      icon: RocketIcon,
      tone: "text-info",
      detail: app.pendingRelease ? app.pendingVersion + " 待部署" : "尚未部署",
      label: "去部署",
      href: base + "/versions?tab=" + VERSION_TAB.RELEASES,
    }
  if (failures)
    return {
      priority: 1,
      icon: HistoryIcon,
      tone: "text-warning",
      detail: "过去 24 小时有 " + failures + " 次检查失败",
      label: "回顾",
      href: base + "/events",
    }
  return null
}

type ActionItem = NonNullable<ReturnType<typeof serviceAction>> & {
  app: ServiceRow["app"]
}

const TREND = { CHECKS: "checks", AVAILABILITY: "availability" } as const
type Trend = (typeof TREND)[keyof typeof TREND]

/** 按应用聚合过去 24 小时的检查，在趋势卡片内切换时段并查看拓扑。 */
export function AppsMonitor({ data }: { data: AppMonitor | null }) {
  const [status, setStatus] = useState<SubAppStatus | null>(null)
  const [selectedId, setSelectedId] = useState("")
  const [hour, setHour] = useState<number | null>(null)
  const [trend, setTrend] = useState<Trend>(TREND.CHECKS)
  const plot = useViewMotion(JSON.stringify([trend, selectedId]))
  const chart = useRef<HTMLHeadingElement>(null)
  const gradient = useId()
  if (!data)
    return (
      <div role="status" aria-label="正在加载运行总览" className="grid gap-4">
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  if (!data.items.length)
    return (
      <div className="flex flex-col items-center gap-3">
        <EmptyState title="还没有应用" icon={BlocksIcon} />
        <Button
          nativeButton={false}
          render={<Link to={MARKET_PATH} />}
          variant="outline"
        >
          从应用市场安装
        </Button>
      </div>
    )

  const times = monitorTimes(data.generatedAt)
  const selected = data.items.find((app) => app.id === selectedId)
  const apps = selected ? [selected] : data.items
  const requests = apps.reduce((sum, app) => sum + app.requests24h, 0)
  const availability = trend === TREND.AVAILABILITY
  const series = times.slice(0, 24).map((label, i) => {
    let passed = 0,
      failed = 0
    for (const app of apps) {
      const bucket = data.hours[app.id][i]
      passed += bucket.passed
      failed += bucket.total - bucket.passed
    }
    return {
      label,
      range: label + " – " + times[i + 1],
      passed,
      failed,
      availability: passed + failed ? (100 * passed) / (passed + failed) : null,
    }
  })
  const passed = series.reduce((n, b) => n + b.passed, 0)
  const failed = series.reduce((n, b) => n + b.failed, 0)
  const total = passed + failed
  const rows = data.items
    .map((app) => {
      const buckets = data.hours[app.id]
      const rowTotal = buckets.reduce((n, b) => n + b.total, 0)
      const failures = buckets.reduce((n, b) => n + b.total - b.passed, 0)
      const row = {
        app,
        buckets,
        total: rowTotal,
        failures,
        availability: rowTotal ? (rowTotal - failures) / rowTotal : null,
      }
      return { ...row, action: serviceAction(row) }
    })
    .sort(
      (a, b) =>
        (b.action?.priority ?? 0) - (a.action?.priority ?? 0) ||
        b.failures - a.failures ||
        b.app.requests24h - a.app.requests24h
    )
  const actions: ActionItem[] = rows.flatMap((row) =>
    row.action ? [{ app: row.app, ...row.action }] : []
  )
  const blocking = actions.filter((item) => item.priority >= 4)
  const topBlocking = blocking[0]

  const metrics = [
    {
      label: "请求量",
      value: requests.toLocaleString(),
      icon: ArrowLeftRightIcon,
      color: "text-muted-foreground",
    },
    {
      label: "检查通过",
      value: passed.toLocaleString(),
      icon: CircleCheckIcon,
      color: "text-success",
    },
    {
      label: "检查失败",
      value: failed.toLocaleString(),
      icon: CircleXIcon,
      color: failed ? "text-destructive" : "text-muted-foreground",
    },
    {
      label: "可用率",
      value: formatPercent(total ? passed / total : null),
      icon: ActivityIcon,
      color: "text-info",
    },
  ]
  return (
    <div className="@container mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-4 tabular-nums">
      <h1 className="sr-only">运行监控</h1>

      {topBlocking && (
        <Alert variant="destructive">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>
            {topBlocking.app.name}：{topBlocking.detail}
          </AlertTitle>
          {blocking.length > 1 && (
            <AlertDescription>
              另有 {blocking.length - 1} 个应用存在异常，请查看下方服务列表。
            </AlertDescription>
          )}
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              nativeButton={false}
              render={<Link to={topBlocking.href} />}
            >
              {topBlocking.label}
            </Button>
          </AlertAction>
        </Alert>
      )}

      <Card className="min-w-0">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <CardTitle>
              <h2
                ref={chart}
                tabIndex={-1}
                className="scroll-mt-4 focus-visible:outline-2 focus-visible:outline-ring"
              >
                近 24 小时
              </h2>
            </CardTitle>
            <OptionSelect
              label="趋势应用"
              value={selected?.id ?? ""}
              className="max-w-44"
              options={[
                { value: "", label: "全部应用" },
                ...data.items.map((app) => ({
                  value: app.id,
                  label: app.name,
                })),
              ]}
              onValueChange={setSelectedId}
            />
            {selected && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setSelectedId("")}
              >
                重置
              </Button>
            )}
            <time
              dateTime={data.generatedAt}
              className="text-xs text-muted-foreground"
            >
              {times[24]} 更新
            </time>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedSwitch<Trend>
              aria-label="健康检查图表"
              value={trend}
              onValueChange={(value) => {
                if (value) setTrend(value)
              }}
            >
              <SegmentedSwitchItem value={TREND.CHECKS}>
                <ChartSplineIcon aria-hidden="true" />
                检查次数
              </SegmentedSwitchItem>
              <SegmentedSwitchItem value={TREND.AVAILABILITY}>
                <ActivityIcon aria-hidden="true" />
                可用率
              </SegmentedSwitchItem>
            </SegmentedSwitch>
            <Dialog>
              <DialogTrigger
                render={<Button type="button" variant="outline" size="sm" />}
              >
                <NetworkIcon aria-hidden="true" />
                服务拓扑
              </DialogTrigger>
              <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                <DialogTitle>服务拓扑</DialogTitle>
                <ServiceTopologyBeam rows={rows} />
              </DialogContent>
            </Dialog>
          </div>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-6">
          <dl className="grid grid-cols-2 gap-y-4 @xl:grid-cols-4">
            {metrics.map(({ label, icon: Icon, value, color }) => (
              <div
                key={label}
                className="flex min-w-0 flex-col gap-1 border-l pl-4 first:border-0 first:pl-0 @max-xl:odd:border-0 @max-xl:odd:pl-0 @3xl:pl-6"
              >
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Icon aria-hidden="true" className={"size-4 " + color} />
                  {label}
                </dt>
                <dd className="text-2xl font-semibold tracking-tight wrap-anywhere">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          {total ? (
            <ChartContainer
              ref={plot}
              config={{
                passed: { label: "通过", color: "var(--success)" },
                failed: { label: "失败", color: "var(--destructive)" },
                availability: { label: "可用率", color: "var(--info)" },
              }}
              className="aspect-auto h-48 w-full has-focus-visible:outline-2 has-focus-visible:outline-ring"
            >
              <AreaChart
                data={series}
                accessibilityLayer
                aria-label={
                  (selected?.name ?? "全部应用") +
                  (availability ? "每小时可用率" : "每小时健康检查结果")
                }
                margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
                onMouseMove={({ activeTooltipIndex }) =>
                  setHour(
                    activeTooltipIndex == null
                      ? null
                      : Number(activeTooltipIndex)
                  )
                }
                onMouseLeave={() => setHour(null)}
              >
                <defs>
                  <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor={
                        availability ? "var(--info)" : "var(--success)"
                      }
                      stopOpacity={0.28}
                    />
                    <stop
                      offset="100%"
                      stopColor={
                        availability ? "var(--info)" : "var(--success)"
                      }
                      stopOpacity={0.025}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 4" />
                <XAxis
                  tick={{ fill: "var(--muted-foreground)" }}
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={30}
                  tickMargin={10}
                />
                <YAxis
                  tick={{ fill: "var(--muted-foreground)" }}
                  width={availability ? 48 : 36}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                  tickFormatter={formatCount}
                  unit={availability ? "%" : undefined}
                  domain={availability ? [0, 100] : [0, "auto"]}
                />
                <ChartTooltip
                  isAnimationActive={false}
                  cursor={false}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, payload) => payload[0].payload.range}
                      formatter={
                        availability
                          ? (value) =>
                              "可用率 " + formatPercent(Number(value) / 100)
                          : undefined
                      }
                    />
                  }
                />
                <Area
                  dataKey={availability ? "availability" : "passed"}
                  type="monotone"
                  stroke={availability ? "var(--info)" : "var(--success)"}
                  fill={"url(#" + gradient + ")"}
                  fillOpacity={1}
                  strokeWidth={2.5}
                  dot={availability ? { r: 2, fill: "var(--info)" } : false}
                  isAnimationActive={false}
                />
                {!availability && failed > 0 && (
                  <Area
                    dataKey="failed"
                    type="monotone"
                    stroke="var(--destructive)"
                    fill="var(--destructive)"
                    fillOpacity={0.1}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                )}
                {hour !== null && (
                  <ReferenceLine
                    x={times[hour]}
                    stroke="var(--muted-foreground)"
                    strokeDasharray="4 3"
                  />
                )}
              </AreaChart>
            </ChartContainer>
          ) : (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
              近 24 小时暂无检查记录
              {selected ? (
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => setSelectedId("")}
                >
                  查看全部应用
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link to={"/apps?view=" + APP_SCOPE.ALL} />}
                >
                  管理部署
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
      <HourContext.Provider
        value={{ hour, setHour, ranges: series.map((b) => b.range) }}
      >
        <ServiceStatusGrid
          rows={rows}
          status={status}
          onStatusChange={setStatus}
          selectedId={selected?.id}
          onSelect={(id) => {
            setSelectedId(id)
            chart.current?.focus({ preventScroll: true })
            chart.current?.scrollIntoView({ block: "nearest" })
          }}
        />
      </HourContext.Provider>
    </div>
  )
}
