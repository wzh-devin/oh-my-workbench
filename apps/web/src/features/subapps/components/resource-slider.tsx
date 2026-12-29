import { Slider } from "@/components/ui/slider"

export const MEMORY_MARKS = [
  { label: "64 MiB", value: 64 },
  { label: "512 MiB", value: 512 },
  { label: "1 GiB", value: 1024 },
  { label: "2 GiB", value: 2048 },
  { label: "4 GiB", value: 4096 },
] as const

export const CPU_MARKS = [
  { label: "0.1 核", value: 100 },
  { label: "0.5 核", value: 500 },
  { label: "1 核", value: 1000 },
  { label: "2 核", value: 2000 },
  { label: "4 核", value: 4000 },
] as const

export const IDLE_MARKS = [
  { label: "不休眠", value: 0 },
  { label: "15 分", value: 15 },
  { label: "1 小时", value: 60 },
  { label: "6 小时", value: 360 },
  { label: "24 小时", value: 1440 },
] as const

/** 预设等距排列，轨道两端为居中的刻度文字留出空间。 */
export function ResourceSlider({
  marks,
  value,
  step,
  label,
  unit,
  disabled,
  onChange,
}: {
  marks: readonly { label: string; value: number }[]
  value: number
  step: number
  label: string
  unit: string
  disabled: boolean
  onChange: (value: number) => void
}) {
  const last = marks.length - 1
  const current = Math.min(marks[last].value, Math.max(marks[0].value, value))
  const index = Math.max(
    0,
    marks.findIndex((mark) => mark.value >= current) - 1
  )
  const start = marks[index].value
  const position = index + (current - start) / (marks[index + 1].value - start)

  return (
    <div className="flex flex-col gap-3 px-6">
      <Slider
        min={0}
        max={last}
        step={0.0001}
        largeStep={1}
        thumbAlignment="center"
        disabled={disabled}
        aria-label={label}
        aria-valuetext={`${current} ${unit}`}
        value={[position]}
        onValueChange={(next, { reason }) => {
          const offset = typeof next === "number" ? next : next[0]
          const segment = Math.min(Math.floor(offset), last - 1)
          const lower = marks[segment].value
          const span = marks[segment + 1].value - lower
          const units = (lower + (offset - segment) * span) / step

          // 方向键每次只移动一个位置细分，按方向取整才能跨到相邻的资源步长。
          if (reason === "keyboard" || reason === "input-change") {
            onChange(
              (offset > position ? Math.ceil(units) : Math.floor(units)) * step
            )
          } else {
            onChange(Math.round(units) * step)
          }
        }}
      />
      {/* 零宽锚点与滑块中心共用轨道端点，文字宽度不参与刻度间距计算。 */}
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        {marks.map((mark) => (
          <span key={mark.value} className="flex w-0 justify-center">
            <button
              type="button"
              disabled={disabled}
              aria-pressed={value === mark.value}
              onClick={() => onChange(mark.value)}
              className="shrink-0 py-0.5 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:font-medium aria-pressed:text-foreground @max-[16rem]/editor:w-min @max-[16rem]/editor:break-keep"
            >
              {mark.label}
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}
