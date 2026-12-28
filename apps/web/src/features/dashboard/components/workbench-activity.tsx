import { useTaskCapabilities } from "@/features/workbench/model/tasks"
import { useMarket } from "@/features/subapps/model/market"
import { ACTIVITY_CAPABILITY } from "@/features/subapps/model/types"
import { useId, useState } from "react"
import { BarChart3Icon, CalendarIcon, TrendingUpIcon } from "lucide-react"
import type { DateRange } from "react-day-picker"
import { zhCN } from "react-day-picker/locale"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { EmptyState } from "@/features/workbench/components/components"
import {
  activityDay,
  fromActivityCalendarDate,
  recentActivityRange,
  toActivityCalendarDate,
  workbenchActivity,
  type ActivityCounts,
} from "../model/activity"

type SeriesKey = "todos" | "mail" | "assets"
type RangePreset = "7" | "14" | "30" | "custom"
type ChartMode = "bar" | "area"

const PRESETS: {
  value: Exclude<RangePreset, "custom">
  days: number
  label: string
}[] = [
  { value: "7", days: 7, label: "7天" },
  { value: "14", days: 14, label: "14天" },
  { value: "30", days: 30, label: "30天" },
]

// Distinct categorical palette vars that stay consistent across light and dark themes.
const CONFIG = {
  todos: { label: "新增待办", color: "var(--color-blue-500)" },
  mail: { label: "收到邮件", color: "var(--color-violet-500)" },
  assets: { label: "上传文件", color: "var(--color-teal-500)" },
} satisfies ChartConfig

const SERIES_ORDER: SeriesKey[] = ["todos", "mail", "assets"]

/** 工作台活动趋势卡片：支持柱状/趋势切换、快捷周期、自定义区间与按模块筛选。 */
export function WorkbenchActivity({
  counts,
  status,
  onRetry,
  className,
}: {
  counts: ActivityCounts
  status: "loading" | "ready" | "error"
  onRetry: () => void
  className?: string
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "")
  const [chartMode, setChartMode] = useState<ChartMode>("bar")
  const [preset, setPreset] = useState<RangePreset>("7")
  const [range, setRange] = useState(() => recentActivityRange(new Date(), 7))
  const [draft, setDraft] = useState<DateRange | undefined>()
  const [open, setOpen] = useState(false)
  const { activityLinks } = useMarket()
  const tasks = useTaskCapabilities()
  const available = SERIES_ORDER.filter((key) =>
    key === "todos"
      ? tasks.available
      : activityLinks.has(
          key === "mail" ? ACTIVITY_CAPABILITY.MAIL : ACTIVITY_CAPABILITY.ASSETS
        )
  )
  const [visible, setVisible] = useState<Record<SeriesKey, boolean>>({
    todos: tasks.available,
    mail: activityLinks.has(ACTIVITY_CAPABILITY.MAIL),
    assets: activityLinks.has(ACTIVITY_CAPABILITY.ASSETS),
  })

  const records = workbenchActivity(counts, range)
  const activeSeries = available.filter((key) => visible[key])
  const topSeries = activeSeries[activeSeries.length - 1]

  const totals: Record<SeriesKey, number> = {
    todos: records.reduce((sum, item) => sum + item.todos, 0),
    mail: records.reduce((sum, item) => sum + item.mail, 0),
    assets: records.reduce((sum, item) => sum + item.assets, 0),
  }
  const activeTotal = activeSeries.reduce((sum, key) => sum + totals[key], 0)
  const dailyAvg =
    records.length > 0 ? (activeTotal / records.length).toFixed(1) : "0"

  const peakRecord = records.reduce<{ day: string; value: number } | null>(
    (best, item) => {
      const value = activeSeries.reduce((sum, key) => sum + item[key], 0)
      if (value <= 0) return best
      if (!best || value > best.value) return { day: item.day, value }
      return best
    },
    null
  )

  /** Keep one enabled series visible even after the last legend item is clicked. */
  const toggleSeries = (key: SeriesKey) => {
    setVisible((current) => {
      const next = { ...current, [key]: !current[key] }
      const remaining = available.filter((k) => next[k])
      if (remaining.length === 0) {
        return current
      }
      return next
    })
  }

  const applyPreset = (value: Exclude<RangePreset, "custom">) => {
    const target = PRESETS.find((item) => item.value === value)
    if (!target) return
    setPreset(value)
    setRange(recentActivityRange(new Date(), target.days))
  }

  const rangeLabel = `${activityDay(range.from).slice(5).replace("-", "/")} — ${activityDay(range.to).slice(5).replace("-", "/")}`
  const summaryText =
    status === "loading"
      ? "正在统计区间动态…"
      : activeTotal > 0
        ? `区间共 ${activeTotal} 条 · 日均 ${dailyAvg}${peakRecord ? ` · 峰值 ${peakRecord.day} (${peakRecord.value})` : ""}`
        : "所选区间暂无动态"

  return (
    <Card size="sm" className={cn("min-w-0", className)}>
      <CardHeader className="border-b">
        <CardTitle>工作台动态</CardTitle>
        <CardDescription className="text-xs tabular-nums">
          {summaryText}
        </CardDescription>
        <CardAction>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ToggleGroup
              multiple={false}
              value={[chartMode]}
              onValueChange={(value: string[]) => {
                if (value[0] === "bar" || value[0] === "area") {
                  setChartMode(value[0])
                }
              }}
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="切换图表形态"
            >
              <ToggleGroupItem
                value="bar"
                aria-label="堆叠柱状图"
                className="text-muted-foreground data-pressed:text-foreground"
              >
                <BarChart3Icon aria-hidden="true" />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="area"
                aria-label="平滑趋势图"
                className="text-muted-foreground data-pressed:text-foreground"
              >
                <TrendingUpIcon aria-hidden="true" />
              </ToggleGroupItem>
            </ToggleGroup>
            <ToggleGroup
              multiple={false}
              value={preset === "custom" ? [] : [preset]}
              onValueChange={(value: string[]) => {
                const next = PRESETS.find((item) => item.value === value[0])
                if (next) applyPreset(next.value)
              }}
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="快捷日期范围"
            >
              {PRESETS.map((item) => (
                <ToggleGroupItem
                  key={item.value}
                  value={item.value}
                  className="text-muted-foreground data-pressed:text-foreground"
                >
                  {item.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Popover
              open={open}
              onOpenChange={(next) => {
                if (next)
                  setDraft({
                    from: toActivityCalendarDate(range.from),
                    to: toActivityCalendarDate(range.to),
                  })
                setOpen(next)
              }}
            >
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`自定义日期范围：${rangeLabel}`}
                    className="tabular-nums"
                  />
                }
              >
                <CalendarIcon aria-hidden="true" />
                {rangeLabel}
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="w-auto p-0"
                aria-label="选择活动日期"
              >
                <Calendar
                  mode="range"
                  selected={draft}
                  onSelect={setDraft}
                  resetOnSelect
                  defaultMonth={toActivityCalendarDate(range.to)}
                  today={toActivityCalendarDate(new Date())}
                  locale={zhCN}
                  autoFocus
                />
                <div className="flex items-center justify-between gap-3 border-t p-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      applyPreset("7")
                      setOpen(false)
                    }}
                  >
                    最近 7 天
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!draft?.from || !draft.to}
                    onClick={() => {
                      if (!draft?.from || !draft.to) return
                      setPreset("custom")
                      setRange({
                        from: fromActivityCalendarDate(draft.from),
                        to: fromActivityCalendarDate(draft.to),
                      })
                      setOpen(false)
                    }}
                  >
                    应用
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="筛选活动模块"
        >
          {available.map((key) => {
            const active = visible[key]
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleSeries(key)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "border-border bg-muted/60 text-foreground hover:bg-muted"
                    : "border-transparent bg-transparent text-muted-foreground opacity-60 hover:bg-muted/40 hover:opacity-100"
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: CONFIG[key].color }}
                />
                <span>{CONFIG[key].label}</span>
                <span className="font-medium tabular-nums">
                  {status === "loading" ? "—" : totals[key]}
                </span>
              </button>
            )
          })}
        </div>
        <div className="flex h-60 flex-col justify-center" aria-live="polite">
          {status === "loading" ? (
            <Skeleton
              className="h-56 w-full"
              role="status"
              aria-label="正在读取活动"
            />
          ) : status === "error" ? (
            <EmptyState title="活动读取失败" action="重试" onAction={onRetry} />
          ) : chartMode === "bar" ? (
            <ChartContainer config={CONFIG} className="aspect-auto h-60 w-full">
              <BarChart
                data={records}
                accessibilityLayer
                margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              >
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 3"
                  stroke="var(--border)"
                />
                <XAxis
                  dataKey="day"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={16}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  width={26}
                />
                <ChartTooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.45 }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, payload) =>
                        String(payload[0]?.payload?.date ?? "").replaceAll(
                          "-",
                          "/"
                        )
                      }
                    />
                  }
                />
                {visible.todos && (
                  <Bar
                    dataKey="todos"
                    stackId="activity"
                    maxBarSize={28}
                    radius={topSeries === "todos" ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                    fill="var(--color-todos)"
                    isAnimationActive={false}
                  />
                )}
                {visible.mail && (
                  <Bar
                    dataKey="mail"
                    stackId="activity"
                    maxBarSize={28}
                    radius={topSeries === "mail" ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                    fill="var(--color-mail)"
                    isAnimationActive={false}
                  />
                )}
                {visible.assets && (
                  <Bar
                    dataKey="assets"
                    stackId="activity"
                    maxBarSize={28}
                    radius={
                      topSeries === "assets" ? [4, 4, 0, 0] : [0, 0, 0, 0]
                    }
                    fill="var(--color-assets)"
                    isAnimationActive={false}
                  />
                )}
              </BarChart>
            </ChartContainer>
          ) : (
            <ChartContainer config={CONFIG} className="aspect-auto h-60 w-full">
              <AreaChart
                data={records}
                accessibilityLayer
                margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              >
                <defs>
                  {available.map((key) => (
                    <linearGradient
                      key={key}
                      id={`act-area-${uid}-${key}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="0%"
                        stopColor={CONFIG[key].color}
                        stopOpacity={0.28}
                      />
                      <stop
                        offset="100%"
                        stopColor={CONFIG[key].color}
                        stopOpacity={0.02}
                      />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 3"
                  stroke="var(--border)"
                />
                <XAxis
                  dataKey="day"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={16}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  width={26}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, payload) =>
                        String(payload[0]?.payload?.date ?? "").replaceAll(
                          "-",
                          "/"
                        )
                      }
                    />
                  }
                />
                {visible.todos && (
                  <Area
                    type="monotone"
                    dataKey="todos"
                    stroke="var(--color-todos)"
                    strokeWidth={2}
                    fill={`url(#act-area-${uid}-todos)`}
                    isAnimationActive={false}
                  />
                )}
                {visible.mail && (
                  <Area
                    type="monotone"
                    dataKey="mail"
                    stroke="var(--color-violet-500)"
                    strokeWidth={2}
                    fill={`url(#act-area-${uid}-mail)`}
                    isAnimationActive={false}
                  />
                )}
                {visible.assets && (
                  <Area
                    type="monotone"
                    dataKey="assets"
                    stroke="var(--color-teal-500)"
                    strokeWidth={2}
                    fill={`url(#act-area-${uid}-assets)`}
                    isAnimationActive={false}
                  />
                )}
              </AreaChart>
            </ChartContainer>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
