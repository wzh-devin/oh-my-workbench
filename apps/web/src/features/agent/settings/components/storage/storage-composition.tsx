import { useEffect, useRef } from "react"
import { useReducedMotion } from "motion/react"
import { init, use as register_charts, type ComposeOption } from "echarts/core"
import { PieChart, type PieSeriesOption } from "echarts/charts"
import {
  TooltipComponent,
  type TooltipComponentOption,
} from "echarts/components"
import { SVGRenderer } from "echarts/renderers"
import { formatSize } from "@/features/workbench/model/model"
import type { StorageStatistics } from "../../api/settings-client"

register_charts([PieChart, TooltipComponent, SVGRenderer])

/** 仅管理图表实例与容器生命周期，统计请求仍由页面负责。 */
export default function StorageComposition({
  categories,
  colors,
}: Pick<StorageStatistics, "categories"> & { colors: string[] }) {
  const container = useRef<HTMLDivElement>(null)
  const reducedMotion = useReducedMotion()
  const used = categories.reduce((sum, category) => sum + category.bytes, 0)
  useEffect(() => {
    const element = container.current
    if (!element) return
    const chart = init(element, undefined, { renderer: "svg" })
    chart.setOption<ComposeOption<PieSeriesOption | TooltipComponentOption>>({
      animation: !reducedMotion,
      animationDuration: 0,
      animationDurationUpdate: 0,
      stateAnimation: reducedMotion
        ? { duration: 0 }
        : { duration: 150, easing: "cubicOut" },
      color: colors,
      tooltip: {
        trigger: "item",
        // 提示独立于 SVG 命中层，避免反复抢占扇区触发显隐。
        renderMode: "html",
        appendTo: "body",
        enterable: false,
        transitionDuration: 0,
        confine: true,
        backgroundColor: "var(--popover)",
        borderColor: "var(--border)",
        textStyle: {
          color: "var(--popover-foreground)",
          fontSize: 14,
          fontFamily: getComputedStyle(element).fontFamily,
        },
        valueFormatter: (value) =>
          `${formatSize(Number(value))} · ${used ? ((Number(value) / used) * 100).toFixed(1) : 0}%`,
      },
      series: [
        {
          type: "pie",
          radius: ["64%", "88%"],
          label: { show: false },
          labelLine: { show: false },
          emphasis: {
            scale: true,
            scaleSize: 6,
            itemStyle: { color: "inherit" },
          },
          itemStyle: { borderWidth: 2, borderColor: "var(--card)" },
          stillShowZeroSum: false,
          showEmptyCircle: true,
          emptyCircleStyle: { color: "var(--muted)" },
          data: used
            ? categories.map((category) => ({
                name: category.name,
                value: category.bytes,
              }))
            : [],
        },
      ],
    })
    const observer = new ResizeObserver(() => {
      if (element.clientWidth && element.clientHeight) chart.resize()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      chart.dispose()
    }
  }, [categories, colors, used, reducedMotion])

  return (
    <div className="relative mx-auto aspect-square w-full max-w-56 shrink-0 basis-52">
      <div
        ref={container}
        role="img"
        aria-label={`分类占用：${categories.map((category) => `${category.name} ${formatSize(category.bytes)}，占${used ? ((category.bytes / used) * 100).toFixed(1) : 0}%`).join("；")}`}
        className="absolute inset-0"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1"
      >
        <span className="text-xs text-muted-foreground">已用空间</span>
        <span className="text-sm font-medium tabular-nums">
          {formatSize(used)}
        </span>
      </div>
    </div>
  )
}
