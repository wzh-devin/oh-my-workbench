import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart"

import { formatCount } from "../model/format"

type HourlyCount = {
  label: string
  range: string
  passed: number
  failed: number
}

/** 按时段堆叠成功与失败次数，零值时保留坐标轴和空数据说明。 */
export function HourlyChart({
  series,
  label,
  success,
  failure,
  empty,
}: {
  series: HourlyCount[]
  label: string
  success: string
  failure: string
  empty: string
}) {
  return (
    <div className="relative">
      <ChartContainer
        config={{
          passed: { label: success, color: "var(--success)" },
          failed: { label: failure, color: "var(--destructive)" },
        }}
        className="aspect-auto h-44 w-full border-b-2 border-transparent has-focus-visible:border-foreground/60 [&_g]:outline-none"
      >
        <BarChart
          data={series}
          accessibilityLayer
          aria-label={label}
          barCategoryGap="14%"
        >
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="label"
            axisLine={false}
            tickLine={false}
            minTickGap={20}
            tickMargin={8}
          />
          <YAxis
            width={40}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
            tickFormatter={formatCount}
          />
          <ChartTooltip
            isAnimationActive={false}
            cursor={{ fill: "var(--muted)" }}
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => payload[0].payload.range}
              />
            }
          />
          <Bar
            dataKey="passed"
            stackId="count"
            fill="var(--color-passed)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="failed"
            stackId="count"
            fill="var(--color-failed)"
            isAnimationActive={false}
          />
        </BarChart>
      </ChartContainer>
      {!series.some((row) => row.passed || row.failed) && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
          {empty}
        </span>
      )}
    </div>
  )
}
