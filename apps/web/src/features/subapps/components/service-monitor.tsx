import { useId, useMemo, useState } from "react"
import { cn } from "cn"
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart"
import { formatDateTime } from "@/lib/format-date-time"

import { formatCount, formatPercent } from "../model/format"
import {
  SUB_APP_STATUS,
  type HealthCheck,
  type SubAppHealth,
  type SubAppStatus,
  type TrafficBucket,
} from "../model/types"
import { HourlyChart } from "./hourly-chart"

const HOUR_MS = 3_600_000

const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

const PROBE_CONFIG = {
  latencyMs: { label: "检查耗时 (ms)", color: "var(--info)" },
}

/** 视觉行内分隔圆点。 */
function InlineDot() {
  return (
    <span
      aria-hidden="true"
      className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
    />
  )
}

/** 以服务端生成时间为准补齐最近 24 小时，没有请求的小时也占一列。 */
function hourlySeries(traffic: TrafficBucket[], generatedAt: string) {
  const byHour = new Map(
    traffic.map((row) => [new Date(row.bucket).getTime(), row])
  )
  const end = Date.parse(generatedAt)
  const current = Math.floor(end / HOUR_MS) * HOUR_MS
  return Array.from({ length: 24 }, (_, index) => {
    const start = current - (23 - index) * HOUR_MS
    const row = byHour.get(start)
    const errors = row ? row.clientErrors + row.serverErrors : 0
    return {
      label: clock.format(start),
      range:
        clock.format(start) +
        " – " +
        clock.format(Math.min(start + HOUR_MS, end)),
      passed: row ? row.requests - errors : 0,
      failed: errors,
    }
  })
}

/** 耗时图与时间轴共用检查时间，避免同一分钟的不同记录被同时高亮。 */
function LatencyChart({
  probes,
  highlightedProbe,
  compact,
}: {
  compact: boolean
  probes: HealthCheck[]
  highlightedProbe?: HealthCheck
}) {
  const gradientId = useId()
  const latencies = probes.map((check) => check.latencyMs)
  const avg = Math.round(
    latencies.reduce((sum, value) => sum + value, 0) / latencies.length
  )
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium tracking-tight">检查耗时</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {!compact && (
            <>
              <span>最低 {Math.min(...latencies)} ms</span>
              <InlineDot />
            </>
          )}
          <span>平均 {avg} ms</span>
          <InlineDot />
          <span>峰值 {Math.max(...latencies)} ms</span>
        </div>
      </div>
      <ChartContainer
        config={PROBE_CONFIG}
        className="aspect-auto h-44 w-full border-b-2 border-transparent has-focus-visible:border-foreground/60 [&_g]:outline-none"
      >
        <AreaChart
          data={probes}
          accessibilityLayer
          aria-label="最近的健康检查耗时，单位毫秒"
          margin={compact ? undefined : { right: 8 }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                stopColor="var(--color-latencyMs)"
                stopOpacity={0.22}
              />
              <stop
                offset="100%"
                stopColor="var(--color-latencyMs)"
                stopOpacity={0.02}
              />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="checkedAt"
            tickFormatter={(time) => clock.format(new Date(time))}
            tickLine={false}
            axisLine={false}
            minTickGap={22}
            tickMargin={8}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={42}
            tickFormatter={formatCount}
          />
          {highlightedProbe && (
            <ReferenceLine
              x={highlightedProbe.checkedAt}
              stroke="var(--foreground)"
              strokeOpacity={0.35}
              strokeDasharray="3 3"
            />
          )}
          <ChartTooltip
            isAnimationActive={false}
            content={
              <ChartTooltipContent
                labelFormatter={(_, items) => {
                  const c = items[0]?.payload as HealthCheck | undefined
                  if (!c) return ""
                  return (
                    formatDateTime(c.checkedAt) + (c.ok ? " · 通过" : " · 失败")
                  )
                }}
              />
            }
          />
          <Area
            dataKey="latencyMs"
            type="monotone"
            stroke="var(--color-latencyMs)"
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            isAnimationActive={false}
            activeDot={{ r: 4, strokeWidth: 0 }}
            dot={({ cx, cy, payload }) => {
              const point = payload as HealthCheck
              const isSelected = highlightedProbe?.checkedAt === point.checkedAt
              const radius = isSelected
                ? 5
                : !point.ok || probes.length === 1
                  ? 4
                  : 0
              return (
                <circle
                  key={point.checkedAt}
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill={point.ok ? "var(--info)" : "var(--destructive)"}
                  stroke={isSelected ? "var(--background)" : "none"}
                  strokeWidth={isSelected ? 2 : 0}
                />
              )
            }}
          />
        </AreaChart>
      </ChartContainer>
    </section>
  )
}

/** 服务概览与市场抽屉共享同一份监控快照，检查耗时只覆盖接口返回的最近采样。 */
export function ServiceMonitor({
  data,
  status,
  healthPath,
  compact = false,
}: {
  data: SubAppHealth
  status: SubAppStatus
  healthPath?: string
  compact?: boolean
}) {
  const {
    checks: probes,
    checkCounts: { total, passed },
  } = data
  const trafficSeries = useMemo(
    () => hourlySeries(data.traffic, data.generatedAt),
    [data]
  )
  // 监控只返回最近 48 次记录，刷新后同一个下标可能指向另一次检查。
  const [hoveredAt, setHoveredAt] = useState<string | null>(null)
  const [pinnedAt, setPinnedAt] = useState<string | null>(null)

  const pinnedIndex = probes.findIndex((check) => check.checkedAt === pinnedAt)
  const hoveredIndex = probes.findIndex(
    (check) => check.checkedAt === hoveredAt
  )
  const selectedIndex = hoveredIndex >= 0 ? hoveredIndex : pinnedIndex
  const highlightedProbe = probes[selectedIndex]

  const activeIndex = selectedIndex >= 0 ? selectedIndex : probes.length - 1
  const hasChecks = probes.length > 0

  return (
    <Card size={compact ? "sm" : "default"} className="@container min-w-0">
      <CardHeader className="flex items-center justify-between gap-2">
        <CardTitle>服务监控</CardTitle>
        <span className="text-xs text-muted-foreground">近 24 小时</span>
      </CardHeader>
      <CardContent className={cn("flex flex-col", compact ? "gap-3" : "gap-4")}>
        <div className="grid grid-cols-3 gap-2 divide-x tabular-nums [&>div:not(:first-child)]:pl-2 @sm:[&>div:not(:first-child)]:pl-4">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-muted-foreground">可用率</span>
            <strong className="text-xl font-semibold tracking-tight @lg:text-2xl">
              {formatPercent(data.availability)}
            </strong>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              {compact ? "检查失败" : "检查失败 / 总数"}
            </span>
            <div className="flex flex-wrap items-baseline gap-1">
              <strong className="text-xl font-semibold tracking-tight @lg:text-2xl">
                {total ? total - passed : "—"}
              </strong>
              {(!compact || total > 0) && (
                <span className="text-xs text-muted-foreground">
                  / {total.toLocaleString()}
                </span>
              )}
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-muted-foreground">网关请求</span>
            <strong
              title={data.requests.toLocaleString()}
              className="text-xl font-semibold tracking-tight @lg:text-2xl"
            >
              {formatCount(data.requests)}
            </strong>
          </div>
        </div>
        {hasChecks && (
          <div
            className={cn(
              "flex flex-col border-t",
              compact ? "gap-2 pt-3" : "gap-3 pt-4"
            )}
          >
            <ol
              className="flex gap-0.5 @lg:gap-1"
              aria-label="最近的健康检查"
              onMouseLeave={() => setHoveredAt(null)}
            >
              {probes.map((check, index) => {
                const selected = index === pinnedIndex
                const label = [
                  formatDateTime(check.checkedAt),
                  check.ok ? "通过" : "失败",
                  `${check.latencyMs} ms`,
                  check.detail,
                ]
                  .filter(Boolean)
                  .join(" · ")
                return (
                  <li key={check.checkedAt} className="min-w-0 flex-1">
                    <button
                      type="button"
                      aria-label={label}
                      title={label}
                      aria-pressed={selected}
                      tabIndex={
                        index ===
                        (pinnedIndex < 0 ? probes.length - 1 : pinnedIndex)
                          ? 0
                          : -1
                      }
                      onMouseEnter={() => setHoveredAt(check.checkedAt)}
                      onFocus={() => setHoveredAt(check.checkedAt)}
                      onBlur={() => setHoveredAt(null)}
                      onClick={() => {
                        setHoveredAt(null)
                        setPinnedAt(selected ? null : check.checkedAt)
                      }}
                      onKeyDown={(event) => {
                        // 整条时间轴只占一个 Tab 停靠点，方向键逐次预览。
                        const item = event.currentTarget.parentElement
                        const next =
                          event.key === "ArrowLeft"
                            ? item?.previousElementSibling
                            : event.key === "ArrowRight"
                              ? item?.nextElementSibling
                              : null
                        if (next) {
                          event.preventDefault()
                          next.querySelector("button")?.focus()
                        }
                      }}
                      className={cn(
                        "block h-5 w-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        check.ok
                          ? "bg-success/75 hover:bg-success"
                          : "bg-destructive",
                        index === activeIndex && check.ok && "bg-success",
                        selected && "scale-y-125"
                      )}
                    />
                  </li>
                )
              })}
            </ol>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
              <span>{clock.format(new Date(probes[0].checkedAt))}</span>
              <span className="truncate" title={healthPath}>
                {healthPath ??
                  (highlightedProbe
                    ? `${clock.format(new Date(highlightedProbe.checkedAt))} · ${highlightedProbe.ok ? "通过" : "失败"} · ${highlightedProbe.latencyMs} ms`
                    : `最近 ${probes.length} 次检查`)}
              </span>
              <span>
                {clock.format(new Date(probes[probes.length - 1].checkedAt))}
              </span>
            </div>
          </div>
        )}
        <div
          className={cn(
            "grid min-w-0 items-start gap-4 border-t",
            compact
              ? "pt-3 [&_[data-slot=chart]]:h-36"
              : "pt-4 @4xl:grid-cols-2 @lg:[&_[data-slot=chart]]:h-48",
            compact && hasChecks && "@xl:grid-cols-2"
          )}
        >
          {hasChecks ? (
            <LatencyChart
              probes={probes}
              highlightedProbe={highlightedProbe}
              compact={compact}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {status === SUB_APP_STATUS.STOPPED
                ? "服务已停用，启动后恢复检查"
                : status === SUB_APP_STATUS.SLEEPING
                  ? "服务休眠中，唤醒后恢复检查"
                  : "暂无健康检查记录"}
            </p>
          )}
          <section
            className={cn(
              "flex min-w-0 flex-col gap-2 border-t pt-3",
              compact
                ? hasChecks && "@xl:border-t-0 @xl:border-l @xl:pt-0 @xl:pl-4"
                : "@4xl:border-t-0 @4xl:border-l @4xl:pt-0 @4xl:pl-4"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium tracking-tight">网关请求</h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                {!compact && <span>近 24 小时</span>}
                {!compact && data.errorRate !== null && (
                  <span>5xx 占比 {formatPercent(data.errorRate)}</span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full bg-success"
                  />
                  正常
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full bg-destructive"
                  />
                  4xx / 5xx
                </span>
              </div>
            </div>
            <HourlyChart
              series={trafficSeries}
              label="近 24 小时网关请求"
              success="正常"
              failure="4xx / 5xx"
              empty="近 24 小时没有网关请求"
            />
          </section>
        </div>
      </CardContent>
    </Card>
  )
}
