import { useId, type ReactNode } from "react"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { cn } from "cn"
import {
  Area,
  AreaChart,
  Cell,
  Pie,
  PieChart,
  ReferenceDot,
  XAxis,
  YAxis,
} from "recharts"

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"

import { ArrowRightIcon } from "lucide-react"

type Segment = { key: string; label: string; count: number; tone: string }

/** Render a dashboard metric with its chart and linked action. */
export function StatCard({
  icon,
  title,
  period,
  badge,
  value,
  total,
  basis,
  children,
  action,
}: {
  icon: ReactNode
  title: string
  /** The window the card's picture covers. */
  period?: string
  /** Optional status badge shown in the top-right slot. */
  badge?: ReactNode
  value: ReactNode
  total?: number
  basis: ReactNode
  children?: ReactNode
  action: { label: string; onClick: (origin: HTMLElement) => void }
}) {
  return (
    <Card size="sm" className="h-full min-w-0">
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="flex min-w-0 items-center gap-2 text-muted-foreground [&_svg:not([class*=size-])]:size-4">
          {icon}
          <span className="truncate text-sm font-medium text-foreground">
            {title}
          </span>
          <div className="ms-auto flex shrink-0 items-center">
            {badge ??
              (period ? <span className="text-xs">{period}</span> : null)}
          </div>
        </div>
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-2xl leading-8 font-semibold tracking-tight tabular-nums">
              {value}
              {total === undefined ? null : (
                <span className="text-base font-normal text-muted-foreground">
                  /{total}
                </span>
              )}
            </span>
          </div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {basis}
          </div>
        </div>
        {children}
      </CardContent>
      <CardFooter>
        <button
          type="button"
          onClick={(event) => action.onClick(event.currentTarget)}
          className="group/action flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-full text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="truncate">{action.label}</span>
          <span className="flex shrink-0 transition-transform duration-150 group-hover/action:translate-x-0.5 motion-reduce:transition-none [&_svg:not([class*=size-])]:size-4">
            <ArrowRightIcon aria-hidden="true" />
          </span>
        </button>
      </CardFooter>
    </Card>
  )
}

/** One rounded run per group, sized by its count, then a counted legend. */
export function SegmentBar({
  segments,
  label,
}: {
  segments: Segment[]
  label: string
}) {
  const shown = segments.filter((segment) => segment.count > 0)
  const columns =
    segments.length === 3
      ? "grid-cols-3"
      : segments.length === 1
        ? "grid-cols-1"
        : "grid-cols-2"
  return (
    <div className="mt-auto flex flex-col gap-2">
      <div
        role="img"
        aria-label={`${label}: ${shown.length ? shown.map((segment) => `${segment.count} ${segment.label}`).join(", ") : "暂无数据"}`}
        className="flex h-2 w-full gap-1"
      >
        {shown.length > 0 ? (
          shown.map((segment) => (
            <span
              key={segment.key}
              className={cn("h-full min-w-1.5 rounded-full", segment.tone)}
              style={{ flexGrow: segment.count }}
            />
          ))
        ) : (
          <span className="h-full w-full rounded-full bg-muted" />
        )}
      </div>
      <dl className={cn("grid gap-x-3 gap-y-1", columns)}>
        {segments.map((segment) => (
          <div
            key={segment.key}
            className="flex min-w-0 items-center gap-1.5 text-xs"
          >
            <span
              aria-hidden="true"
              className={cn("size-2 shrink-0 rounded-full", segment.tone)}
            />
            <dt className="min-w-0 truncate text-muted-foreground">
              {segment.label}
            </dt>
            <dd className="ms-auto font-medium text-foreground tabular-nums">
              {segment.count}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export type SparklinePoint = { date: string; day: string; value: number }

/** Compact 7-day area sparkline with hover tooltip for KPI cards. */
export function SparklineArea({
  points,
  color,
  seriesLabel,
  summaryLabel,
}: {
  points: SparklinePoint[]
  color: string
  seriesLabel: string
  summaryLabel: string
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "")
  const fillId = `kpi-spark-${uid}`
  const last = points[points.length - 1]
  const peak = Math.max(1, ...points.map((point) => point.value))
  const config = {
    value: { label: seriesLabel, color },
  } satisfies ChartConfig

  return (
    <div className="mt-auto flex flex-col gap-1">
      <div role="img" aria-label={summaryLabel} className="h-12 w-full">
        <ChartContainer
          config={config}
          className="aspect-auto h-12 w-full"
          initialDimension={{ width: 220, height: 48 }}
        >
          <AreaChart
            data={points}
            margin={{ top: 6, right: 6, bottom: 2, left: 2 }}
          >
            <defs>
              <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.24} />
                <stop offset="100%" stopColor={color} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <XAxis dataKey="day" hide />
            <YAxis hide domain={[0, peak]} />
            <ChartTooltip
              cursor={{
                stroke: color,
                strokeOpacity: 0.35,
                strokeDasharray: "2 2",
              }}
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) =>
                    String(payload[0]?.payload?.date ?? "").replaceAll("-", "/")
                  }
                />
              }
            />
            <Area
              dataKey="value"
              type="monotone"
              stroke={color}
              strokeWidth={1.75}
              fill={`url(#${fillId})`}
              fillOpacity={1}
              dot={false}
              activeDot={{
                r: 3.5,
                fill: color,
                stroke: "var(--card)",
                strokeWidth: 2,
              }}
              isAnimationActive={false}
            />
            {last ? (
              <ReferenceDot
                x={last.day}
                y={last.value}
                r={3}
                fill={color}
                stroke="var(--card)"
                strokeWidth={1.5}
              />
            ) : null}
          </AreaChart>
        </ChartContainer>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
        <span>{points[0]?.day ?? ""}</span>
        <span>今日 {last?.value ?? 0}</span>
      </div>
    </div>
  )
}

/** Compact donut gauge showing completion progress alongside counted legend. */
export function CompletionDonut({
  done,
  open,
  openColor,
  openLabel,
  doneLabel,
}: {
  done: number
  open: number
  openColor: string
  openLabel: string
  doneLabel: string
}) {
  const total = done + open
  const rate = total > 0 ? Math.round((done / total) * 100) : 100
  const chartData =
    total > 0
      ? [
          { name: doneLabel, value: done, fill: "var(--success)" },
          { name: openLabel, value: open, fill: openColor },
        ]
      : [{ name: "暂无", value: 1, fill: "var(--muted)" }]
  const config = {
    done: { label: doneLabel, color: "var(--success)" },
    open: { label: openLabel, color: openColor },
  } satisfies ChartConfig

  return (
    <div className="mt-auto flex items-center gap-3">
      <div
        role="img"
        aria-label={`${doneLabel} ${done}，${openLabel} ${open}，完成率 ${rate}%`}
        className="relative size-14 shrink-0"
      >
        <ChartContainer
          config={config}
          className="aspect-square size-14"
          initialDimension={{ width: 56, height: 56 }}
        >
          <PieChart>
            <Pie
              data={chartData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={18}
              outerRadius={26}
              startAngle={90}
              endAngle={-270}
              strokeWidth={0}
              isAnimationActive={false}
            >
              {chartData.map((entry) => (
                <Cell key={entry.name} fill={entry.fill} />
              ))}
            </Pie>
          </PieChart>
        </ChartContainer>
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs font-medium text-foreground tabular-nums">
          {rate}%
        </span>
      </div>
      <dl className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs">
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: openColor }}
          />
          <dt className="truncate text-muted-foreground">{openLabel}</dt>
          <dd className="ms-auto font-medium text-foreground tabular-nums">
            {open}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-success"
          />
          <dt className="truncate text-muted-foreground">{doneLabel}</dt>
          <dd className="ms-auto font-medium text-foreground tabular-nums">
            {done}
          </dd>
        </div>
      </dl>
    </div>
  )
}
