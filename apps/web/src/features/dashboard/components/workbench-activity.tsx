import { useState } from "react"
import { CalendarIcon } from "lucide-react"
import type { DateRange } from "react-day-picker"
import { zhCN } from "react-day-picker/locale"
import { Bar, BarChart, XAxis, YAxis } from "recharts"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Card, CardContent } from "@/components/ui/card"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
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
import { SectionHeader } from "./section-header"

const CONFIG = {
  todos: { label: "新增待办", color: "var(--chart-1)" },
  mail: { label: "收到邮件", color: "var(--chart-2)" },
  assets: { label: "上传文件", color: "var(--chart-3)" },
} satisfies ChartConfig

/** 日期范围只影响活动图，完整选择应用后才更新；关闭弹层丢弃草稿。 */
export function WorkbenchActivity({
  counts,
  status,
  onRetry,
}: {
  counts: ActivityCounts
  status: "loading" | "ready" | "error"
  onRetry: () => void
}) {
  const [range, setRange] = useState(() => recentActivityRange(new Date()))
  const [draft, setDraft] = useState<DateRange | undefined>()
  const [open, setOpen] = useState(false)
  const records = workbenchActivity(counts, range)
  const resetRange = () => {
    setRange(recentActivityRange(new Date()))
    setOpen(false)
  }
  const rangeLabel = `${activityDay(range.from).replaceAll("-", "/")} — ${activityDay(range.to).replaceAll("-", "/")}`
  return (
    <Card className="min-w-0 gap-0 py-0 lg:col-span-2">
      <SectionHeader title="工作台活动" description={null}>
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
                variant="ghost"
                size="sm"
                aria-label={`活动日期范围：${rangeLabel}`}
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
                onClick={resetRange}
              >
                最近 7 天
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!draft?.from || !draft.to}
                onClick={() => {
                  if (!draft?.from || !draft.to) return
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
      </SectionHeader>
      <CardContent className="flex flex-1 flex-col justify-center py-4">
        <div
          className="flex h-64 flex-col justify-center gap-3"
          aria-live="polite"
        >
          {status === "loading" ? (
            <Skeleton
              className="h-56 w-full"
              role="status"
              aria-label="正在读取活动"
            />
          ) : status === "error" ? (
            <EmptyState title="活动读取失败" action="重试" onAction={onRetry} />
          ) : (
            <>
              <ChartContainer
                config={CONFIG}
                className="aspect-auto h-56 w-full"
              >
                <BarChart data={records} accessibilityLayer>
                  <XAxis
                    dataKey="day"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={10}
                  />
                  <YAxis
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    width={24}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        labelFormatter={(_, payload) =>
                          payload[0]?.payload.date.replaceAll("-", "/")
                        }
                      />
                    }
                  />
                  <Bar
                    dataKey="todos"
                    stackId="activity"
                    fill="var(--color-todos)"
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="mail"
                    stackId="activity"
                    fill="var(--color-mail)"
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="assets"
                    stackId="activity"
                    fill="var(--color-assets)"
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartContainer>
              <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
                {Object.entries(CONFIG).map(([key, value]) => (
                  <span key={key} className="flex items-center gap-2">
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: value.color }}
                    />
                    {value.label}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
