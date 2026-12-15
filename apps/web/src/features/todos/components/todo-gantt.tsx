import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react"
import {
  addDays,
  differenceInCalendarDays,
  format,
  isSameDay,
  isWeekend,
  parseISO,
  startOfWeek,
} from "date-fns"
import { zhCN } from "date-fns/locale"
import {
  CalendarPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  ListChecksIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { Todo } from "@/features/workbench/model/model"
import type { TodoPriority } from "../model/configuration"
import { cn } from "@/lib/utils"

const GANTT_SCALE = {
  DAY: "day",
  WEEK: "week",
  MONTH: "month",
} as const
type GanttScale = (typeof GANTT_SCALE)[keyof typeof GANTT_SCALE]

const SCALE_CONFIG: Record<
  GanttScale,
  {
    label: string
    dayWidth: number
    totalDays: number
    leadDays: number
    jumpDays: number
  }
> = {
  day: { label: "日", dayWidth: 56, totalDays: 42, leadDays: 7, jumpDays: 7 },
  week: {
    label: "周",
    dayWidth: 38,
    totalDays: 84,
    leadDays: 14,
    jumpDays: 14,
  },
  month: {
    label: "月",
    dayWidth: 14,
    totalDays: 168,
    leadDays: 21,
    jumpDays: 30,
  },
}

const DEFAULT_LEFT_WIDTH = 320
const MIN_LEFT_WIDTH = 240
const MAX_LEFT_WIDTH = 480
const FALLBACK_BAR_COLOR = "#71717a"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const SWAP_TRANSITION = { duration: 0.15, ease: REVEAL_EASE }
const HUD_TRANSITION = { duration: 0.1, ease: REVEAL_EASE }
const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

type TodoSpan = {
  start: Date
  end: Date
  days: number
}

/** 解析待办的计划/截止区间（闭区间）；无日期返回 null。 */
function spanFor(todo: Todo): TodoSpan | null {
  const startText = todo.plannedFor ?? todo.dueDate
  const endText = todo.dueDate ?? todo.plannedFor
  if (!startText || !endText) return null
  const a = parseISO(startText)
  const b = parseISO(endText)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null
  const start = a <= b ? a : b
  const end = a <= b ? b : a
  return {
    start,
    end,
    days: Math.max(1, differenceInCalendarDays(end, start) + 1),
  }
}

/** 计算待办完成百分比：已完成 100%，含子步骤按比例，否则为 0。 */
function progressFor(todo: Todo) {
  if (todo.done) return 100
  if (!todo.steps.length) return 0
  return Math.round(
    (todo.steps.filter((step) => step.done).length / todo.steps.length) * 100
  )
}

/** 根据任务状态返回左侧语义徽章变体。 */
function statusMetaFor(todo: Todo, today: string) {
  if (todo.done) {
    return {
      label: "已完成",
      variant: "success-light" as const,
    }
  }
  if (todo.dueDate && todo.dueDate < today) {
    return {
      label: "已逾期",
      variant: "destructive-light" as const,
    }
  }
  const progress = progressFor(todo)
  if (progress > 0 || (todo.plannedFor && todo.plannedFor <= today)) {
    return {
      label: "进行中",
      variant: "info-light" as const,
    }
  }
  if (todo.priority === 1) {
    return {
      label: "高优先",
      variant: "warning-light" as const,
    }
  }
  return {
    label: "待办",
    variant: "outline" as const,
  }
}

/** 将起止区间格式化为紧凑月日范围。 */
function formatRangeLabel(span: TodoSpan) {
  const s = format(span.start, "MM/dd")
  const e = format(span.end, "MM/dd")
  return s === e ? s : `${s} - ${e}`
}

type DragState = {
  todo: Todo
  kind: "move" | "resize-start" | "resize-end"
  baseStart: Date
  baseEnd: Date
  deltaDays: number
}

/** 渲染加载骨架，保持顶栏与双栏时间轴结构稳定。 */
function GanttSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载甘特图"
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      <div className="flex w-80 shrink-0 flex-col border-r border-border bg-card">
        <div className="flex h-16 items-center justify-between border-b border-border px-3.5">
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="h-3.5 w-20" />
        </div>
        <div className="flex flex-col gap-3 p-3.5">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="flex items-center justify-between gap-3"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Skeleton className="size-4 shrink-0 rounded-sm" />
                <Skeleton className="h-4 w-3/4" />
              </div>
              <Skeleton className="h-5 w-12 rounded-md" />
              <Skeleton className="h-3.5 w-10" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col bg-muted/25">
        <div className="flex h-16 items-center gap-6 border-b border-border bg-card px-6">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-3.5 w-14" />
          ))}
        </div>
        <div className="flex flex-col gap-4 p-6">
          <Skeleton className="ml-8 h-9 w-44 rounded-lg" />
          <Skeleton className="ml-24 h-9 w-64 rounded-lg" />
          <Skeleton className="ml-16 h-9 w-36 rounded-lg" />
          <Skeleton className="ml-40 h-9 w-52 rounded-lg" />
        </div>
      </div>
    </div>
  )
}

/** Notion / Linear 风格待办甘特图：浅灰时间轴底面、白色质感卡片任务条（内置优先级色标/进度/步骤数）、星期与周末网格及点击空白格快速新建。 */
export function TodoGantt({
  title,
  records,
  lists,
  priorities,
  today,
  groupByList,
  loading = false,
  toolbar,
  onSelectTodo,
  onToggleDone,
  onReschedule,
  onCreateTask,
}: {
  title: string
  records: Todo[]
  lists: { id: string; name: string }[]
  priorities: TodoPriority[]
  today: string
  groupByList: boolean
  loading?: boolean
  toolbar: React.ReactNode
  onSelectTodo: (todo: Todo) => void
  onToggleDone: (todo: Todo, done: boolean) => void
  onReschedule: (
    todo: Todo,
    dates: { plannedFor: string; dueDate: string }
  ) => void
  onCreateTask: (dates?: { plannedFor: string; dueDate: string }) => void
}) {
  const [scale, setScale] = useState<GanttScale>(GANTT_SCALE.WEEK)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [panelOpen, setPanelOpen] = useState(true)
  const [leftWidth, setLeftWidth] = useState(DEFAULT_LEFT_WIDTH)
  const [isResizingPanel, setIsResizingPanel] = useState(false)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const didDragRef = useRef(false)
  const didPanRef = useRef(false)
  const highlightTimerRef = useRef<number | null>(null)

  const todayDate = useMemo(() => parseISO(today), [today])
  const config = SCALE_CONFIG[scale]
  const effectiveLeftWidth = panelOpen ? leftWidth : 0

  const priorityMap = useMemo(
    () => new Map(priorities.map((item) => [item.value, item])),
    [priorities]
  )

  // 时间轴起点：以今天为基准向左预留缓冲，若有更早的任务则自动向左延伸。
  const timelineStart = useMemo(() => {
    let earliest = addDays(todayDate, -config.leadDays)
    for (const todo of records) {
      const span = spanFor(todo)
      if (span && span.start < earliest) {
        earliest = addDays(span.start, -3)
      }
    }
    return startOfWeek(earliest, { weekStartsOn: 1 })
  }, [records, todayDate, config.leadDays])

  const totalDays = useMemo(() => {
    let furthest = addDays(timelineStart, config.totalDays)
    for (const todo of records) {
      const span = spanFor(todo)
      if (span && addDays(span.end, 14) > furthest) {
        furthest = addDays(span.end, 14)
      }
    }
    return Math.max(
      config.totalDays,
      differenceInCalendarDays(furthest, timelineStart)
    )
  }, [records, timelineStart, config.totalDays])

  const totalWidth = totalDays * config.dayWidth
  const todayOffset =
    differenceInCalendarDays(todayDate, timelineStart) * config.dayWidth +
    config.dayWidth / 2

  /** 将时间轴滚动到指定像素偏移（相对时间轴起点）。 */
  const scrollTimelineTo = (
    offsetX: number,
    behavior: ScrollBehavior = "smooth"
  ) => {
    const el = scrollRef.current
    if (!el) return
    const visibleTimelineWidth = Math.max(
      120,
      el.clientWidth - effectiveLeftWidth
    )
    const target = Math.max(0, offsetX - visibleTimelineWidth * 0.3)
    el.scrollTo({ left: target, behavior })
  }

  /** 定位到今天。 */
  const scrollToToday = (behavior: ScrollBehavior = "smooth") => {
    scrollTimelineTo(todayOffset, behavior)
  }

  /** 左右步进平移时间轴。 */
  const stepTimeline = (direction: -1 | 1) => {
    const el = scrollRef.current
    if (!el) return
    el.scrollBy({
      left: direction * config.jumpDays * config.dayWidth,
      behavior: "smooth",
    })
  }

  /** 双击左侧任务行：定位到对应时间轴任务条并短暂高亮。 */
  const locateTodo = (todo: Todo) => {
    const span = spanFor(todo)
    if (!span) return
    const left =
      differenceInCalendarDays(span.start, timelineStart) * config.dayWidth
    scrollTimelineTo(left, "smooth")
    setHighlightedId(todo.id)
    if (highlightTimerRef.current)
      window.clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedId(null)
    }, 1200)
  }

  /** 根据点击在时间轴上的 X 坐标计算对应 3 天排期。 */
  const datesFromClick = (clientX: number, containerLeft: number) => {
    const offsetDays = Math.floor((clientX - containerLeft) / config.dayWidth)
    const picked = addDays(timelineStart, Math.max(0, offsetDays))
    return {
      plannedFor: format(picked, "yyyy-MM-dd"),
      dueDate: format(addDays(picked, 2), "yyyy-MM-dd"),
    }
  }

  useEffect(() => {
    scrollToToday("auto")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current)
        window.clearTimeout(highlightTimerRef.current)
    }
  }, [])

  // 月份顶栏分组。
  const months = useMemo(() => {
    const out: { key: string; label: string; width: number }[] = []
    for (let i = 0; i < totalDays; i++) {
      const day = addDays(timelineStart, i)
      const key = format(day, "yyyy-MM")
      const last = out[out.length - 1]
      if (last && last.key === key) {
        last.width += config.dayWidth
      } else {
        out.push({
          key,
          label: format(day, "yyyy年M月", { locale: zhCN }),
          width: config.dayWidth,
        })
      }
    }
    return out
  }, [timelineStart, totalDays, config.dayWidth])

  // 日/周视图逐日刻度（明确标出星期一～星期日与周末底色）。
  const days = useMemo(() => {
    const out: {
      key: string
      dayNum: string
      weekday: string
      isToday: boolean
      isWeekendDay: boolean
      isWeekEnd: boolean
    }[] = []
    for (let i = 0; i < totalDays; i++) {
      const day = addDays(timelineStart, i)
      out.push({
        key: format(day, "yyyy-MM-dd"),
        dayNum: format(day, "d"),
        weekday: format(day, "EE", { locale: zhCN }).replace("周", ""),
        isToday: isSameDay(day, todayDate),
        isWeekendDay: isWeekend(day),
        isWeekEnd: day.getDay() === 0,
      })
    }
    return out
  }, [timelineStart, totalDays, todayDate])

  // 月视图按周分栏。
  const monthWeeks = useMemo(() => {
    const out: {
      key: string
      label: string
      width: number
      isTodayWeek: boolean
      alt: boolean
    }[] = []
    let idx = 0
    for (let i = 0; i < totalDays; i += 7) {
      const day = addDays(timelineStart, i)
      const spanDays = Math.min(7, totalDays - i)
      const weekEnd = addDays(day, spanDays - 1)
      out.push({
        key: format(day, "yyyy-MM-dd"),
        label: format(day, "M/d"),
        width: spanDays * config.dayWidth,
        isTodayWeek: todayDate >= day && todayDate <= weekEnd,
        alt: idx % 2 === 1,
      })
      idx++
    }
    return out
  }, [timelineStart, totalDays, config.dayWidth, todayDate])

  // 分组策略：仅当智能视图下的待办实际横跨多个清单时才按清单拆组；否则直接以当前激活的视图/清单名作为主分组。
  const groups = useMemo(() => {
    if (!records.length) return []
    if (!groupByList) {
      return [{ id: "single", name: title, items: records }]
    }
    const map = new Map<string, Todo[]>()
    for (const todo of records) {
      const list = map.get(todo.listId) ?? []
      list.push(todo)
      map.set(todo.listId, list)
    }
    if (map.size <= 1) {
      return [{ id: "single", name: title, items: records }]
    }
    const names = new Map(lists.map((item) => [item.id, item.name]))
    return Array.from(map.entries()).map(([id, items]) => ({
      id,
      name: names.get(id) ?? "其他清单",
      items,
    }))
  }, [records, lists, groupByList, title])

  const allCollapsed =
    groups.length > 0 && groups.every((group) => !!collapsed[group.id])

  const toggleAllGroups = () => {
    if (allCollapsed) {
      setCollapsed({})
    } else {
      const next: Record<string, boolean> = {}
      for (const group of groups) next[group.id] = true
      setCollapsed(next)
    }
  }

  const completedCount = records.filter((item) => item.done).length
  const overdueCount = records.filter(
    (item) => !item.done && item.dueDate && item.dueDate < today
  ).length
  const unscheduledCount = records.filter(
    (item) => !item.plannedFor && !item.dueDate
  ).length
  const percent = records.length
    ? Math.round((completedCount / records.length) * 100)
    : 0

  /** 拖拽调整左侧任务栏宽度：拖拽中直接改 CSS 变量，松手提交状态。 */
  const startPanelResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const originX = event.clientX
    const startWidth = leftWidth
    let latestWidth = startWidth
    setIsResizingPanel(true)

    const onMove = (moveEvent: PointerEvent) => {
      latestWidth = Math.min(
        MAX_LEFT_WIDTH,
        Math.max(MIN_LEFT_WIDTH, startWidth + (moveEvent.clientX - originX))
      )
      containerRef.current?.style.setProperty(
        "--gantt-left",
        `${latestWidth}px`
      )
    }

    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      setIsResizingPanel(false)
      setLeftWidth(latestWidth)
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  /** 在时间轴空白处按住拖动，水平平移画布。 */
  const startCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest("[data-gantt-interactive='true']")) return
    const el = scrollRef.current
    if (!el) return
    const originX = event.clientX
    const originScrollLeft = el.scrollLeft
    didPanRef.current = false

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - originX
      if (!didPanRef.current && Math.abs(dx) > 4) {
        didPanRef.current = true
        setIsPanning(true)
      }
      if (didPanRef.current) {
        el.scrollLeft = originScrollLeft - dx
      }
    }

    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      if (didPanRef.current) setIsPanning(false)
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  /** 拖拽移动与边缘拉伸：移动时用 DOM transform 跟手并配吸附虚框，拉伸时与虚框同步实时变宽。 */
  const startDrag = (
    event: ReactPointerEvent<HTMLElement>,
    todo: Todo,
    span: TodoSpan,
    kind: DragState["kind"],
    barElement: HTMLDivElement | null
  ) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    didDragRef.current = false
    const originX = event.clientX
    let lastDelta = 0

    const initial: DragState = {
      todo,
      kind,
      baseStart: span.start,
      baseEnd: span.end,
      deltaDays: 0,
    }
    setDrag(initial)

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - originX
      if (Math.abs(dx) > 3) didDragRef.current = true
      if (kind === "move" && barElement) {
        barElement.style.transform = `translate3d(${dx}px, 0, 0)`
      }
      const nextDelta = Math.round(dx / config.dayWidth)
      if (nextDelta !== lastDelta) {
        lastDelta = nextDelta
        setDrag((current) =>
          current ? { ...current, deltaDays: nextDelta } : current
        )
      }
    }

    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      if (barElement) {
        barElement.style.transform = ""
      }
      const deltaDays = Math.round(
        (upEvent.clientX - originX) / config.dayWidth
      )
      setDrag(null)
      if (!didDragRef.current || deltaDays === 0) return
      let nextStart = initial.baseStart
      let nextEnd = initial.baseEnd
      if (kind === "move") {
        nextStart = addDays(initial.baseStart, deltaDays)
        nextEnd = addDays(initial.baseEnd, deltaDays)
      } else if (kind === "resize-start") {
        const candidate = addDays(initial.baseStart, deltaDays)
        nextStart = candidate > initial.baseEnd ? initial.baseEnd : candidate
      } else {
        const candidate = addDays(initial.baseEnd, deltaDays)
        nextEnd = candidate < initial.baseStart ? initial.baseStart : candidate
      }
      onReschedule(todo, {
        plannedFor: format(nextStart, "yyyy-MM-dd"),
        dueDate: format(nextEnd, "yyyy-MM-dd"),
      })
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  /** 计算任务拖拽吸附后的目标区间。 */
  const snappedSpanFor = (todo: Todo): TodoSpan | null => {
    const base = spanFor(todo)
    if (!base) return null
    if (!drag || drag.todo.id !== todo.id) return base
    let start = drag.baseStart
    let end = drag.baseEnd
    if (drag.kind === "move") {
      start = addDays(drag.baseStart, drag.deltaDays)
      end = addDays(drag.baseEnd, drag.deltaDays)
    } else if (drag.kind === "resize-start") {
      const candidate = addDays(drag.baseStart, drag.deltaDays)
      start = candidate > drag.baseEnd ? drag.baseEnd : candidate
    } else {
      const candidate = addDays(drag.baseEnd, drag.deltaDays)
      end = candidate < drag.baseStart ? drag.baseStart : candidate
    }
    return {
      start,
      end,
      days: Math.max(1, differenceInCalendarDays(end, start) + 1),
    }
  }

  return (
    <TooltipProvider delay={200}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* 顶部控制栏：标题与进度摘要 + 搜索筛选 + 刻度与导航 */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                {title}
              </span>
              <span
                aria-hidden="true"
                className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
              />
              <span className="text-xs text-muted-foreground tabular-nums">
                {records.length} 项待办
              </span>
            </div>

            {records.length > 0 && (
              <>
                <Separator orientation="vertical" className="my-auto h-4" />
                <div className="flex items-center gap-2">
                  <div className="w-20">
                    <Progress aria-label="总体完成进度" value={percent} />
                  </div>
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    {completedCount}/{records.length} ({percent}%)
                  </span>
                </div>
                {overdueCount > 0 && (
                  <Badge variant="destructive-light">
                    {overdueCount} 项逾期
                  </Badge>
                )}
                {unscheduledCount > 0 && (
                  <Badge variant="warning-light">
                    {unscheduledCount} 项待排期
                  </Badge>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {toolbar}
            <Separator orientation="vertical" className="my-auto h-4" />

            {groups.length > 0 && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={
                        allCollapsed ? "展开全部分组" : "折叠全部分组"
                      }
                      onClick={toggleAllGroups}
                    />
                  }
                >
                  {allCollapsed ? (
                    <ChevronsUpDownIcon aria-hidden="true" />
                  ) : (
                    <ChevronsDownUpIcon aria-hidden="true" />
                  )}
                </TooltipTrigger>
                <TooltipContent>
                  {allCollapsed ? "展开全部分组" : "折叠全部分组"}
                </TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={panelOpen ? "收起任务列表" : "展开任务列表"}
                    onClick={() => setPanelOpen((open) => !open)}
                  />
                }
              >
                {panelOpen ? (
                  <PanelLeftCloseIcon aria-hidden="true" />
                ) : (
                  <PanelLeftOpenIcon aria-hidden="true" />
                )}
              </TooltipTrigger>
              <TooltipContent>
                {panelOpen ? "收起任务列表" : "展开任务列表"}
              </TooltipContent>
            </Tooltip>

            <div
              role="group"
              aria-label="时间刻度"
              className="inline-flex items-center rounded-lg bg-muted/80 p-0.5"
            >
              {(
                [GANTT_SCALE.DAY, GANTT_SCALE.WEEK, GANTT_SCALE.MONTH] as const
              ).map((item) => {
                const active = scale === item
                return (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setScale(item)}
                    className={cn(
                      "relative rounded-md px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="todo-gantt-scale-pill"
                        transition={PILL_SPRING}
                        className="pointer-events-none absolute inset-0 rounded-md bg-primary"
                      />
                    )}
                    <span className="relative z-10">
                      {SCALE_CONFIG[item].label}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="inline-flex items-center gap-1">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="向前滚动时间轴"
                onClick={() => stepTimeline(-1)}
              >
                <ChevronLeftIcon aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => scrollToToday("smooth")}
              >
                今天
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="向后滚动时间轴"
                onClick={() => stepTimeline(1)}
              >
                <ChevronRightIcon aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>

        {/* 主体区域：加载骨架与甘特画布平滑淡入切换 */}
        <AnimatePresence mode="wait" initial={false}>
          {loading && records.length === 0 ? (
            <motion.div
              key="skeleton"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={SWAP_TRANSITION}
              className="flex min-h-0 min-w-0 flex-1"
            >
              <GanttSkeleton />
            </motion.div>
          ) : (
            <motion.div
              key="canvas"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={SWAP_TRANSITION}
              ref={containerRef}
              style={{
                ["--gantt-left" as string]: `${effectiveLeftWidth}px`,
              }}
              className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            >
              {/* 贯通全高的左侧栏调宽分割线 */}
              {panelOpen && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="调整任务列表宽度"
                  style={{ left: "var(--gantt-left)" }}
                  onPointerDown={startPanelResize}
                  className="group/resize absolute inset-y-0 z-50 -ml-1 flex w-2 cursor-col-resize justify-center"
                >
                  <span
                    className={cn(
                      "h-full w-0.5 transition-colors",
                      isResizingPanel
                        ? "bg-primary/60"
                        : "bg-transparent group-hover/resize:bg-primary/45"
                    )}
                  />
                </div>
              )}

              <div
                ref={scrollRef}
                onPointerDown={startCanvasPan}
                className={cn(
                  "relative min-h-0 min-w-0 flex-1 scroll-content overflow-auto select-none",
                  isPanning ? "cursor-grabbing" : "cursor-default"
                )}
              >
                <div
                  style={{
                    width: effectiveLeftWidth + totalWidth,
                  }}
                  className="relative flex min-h-full flex-col"
                >
                  {/* 粘性顶栏：左侧表头 + 右侧双层时间标尺 */}
                  <div className="sticky top-0 z-30 flex h-16 shrink-0 border-b border-border bg-card">
                    {panelOpen && (
                      <div
                        data-gantt-interactive="true"
                        style={{ width: "var(--gantt-left)" }}
                        className="sticky left-0 z-40 grid shrink-0 grid-cols-[minmax(0,1fr)_4.25rem_3.25rem] items-center gap-2 border-r border-border bg-card px-3.5 text-xs font-medium text-muted-foreground"
                      >
                        <span>任务</span>
                        <span>状态</span>
                        <span className="text-right">工期</span>
                      </div>
                    )}

                    <div
                      style={{ width: totalWidth }}
                      className="relative flex shrink-0 flex-col bg-card"
                    >
                      {/* 顶层：年月分组 */}
                      <div className="flex h-6 items-center border-b border-border/50">
                        {months.map((month) => (
                          <div
                            key={month.key}
                            style={{ width: month.width }}
                            className="shrink-0 truncate border-r border-border/50 px-2.5 text-xs font-medium text-foreground/80"
                          >
                            {month.label}
                          </div>
                        ))}
                      </div>

                      {/* 底层：日/周清晰标出星期几 + 日期，月视图按周展示（刻度切换平滑过渡） */}
                      <motion.div
                        key={scale}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={SWAP_TRANSITION}
                        className="flex h-10 items-center"
                      >
                        {scale === GANTT_SCALE.MONTH
                          ? monthWeeks.map((col) => (
                              <div
                                key={col.key}
                                style={{ width: col.width }}
                                className={cn(
                                  "flex h-full shrink-0 items-center justify-center border-r border-border/40 text-xs tabular-nums",
                                  col.isTodayWeek
                                    ? "bg-primary/[0.06] font-semibold text-foreground"
                                    : "text-muted-foreground"
                                )}
                              >
                                {col.label}
                              </div>
                            ))
                          : days.map((day) => (
                              <div
                                key={day.key}
                                style={{ width: config.dayWidth }}
                                className={cn(
                                  "flex h-full shrink-0 flex-col items-center justify-center gap-0.5 border-r text-xs tabular-nums",
                                  day.isWeekEnd
                                    ? "border-border/70"
                                    : "border-border/30",
                                  day.isWeekendDay && "bg-muted/45"
                                )}
                              >
                                <span
                                  className={cn(
                                    "leading-none",
                                    day.isToday
                                      ? "font-semibold text-foreground"
                                      : "text-muted-foreground"
                                  )}
                                >
                                  {day.weekday}
                                </span>
                                <span
                                  className={cn(
                                    "inline-flex size-5 items-center justify-center rounded-full leading-none",
                                    day.isToday
                                      ? "bg-primary font-semibold text-primary-foreground"
                                      : day.isWeekendDay
                                        ? "text-muted-foreground"
                                        : "font-medium text-foreground/85"
                                  )}
                                >
                                  {day.dayNum}
                                </span>
                              </div>
                            ))}
                      </motion.div>

                      {/* 今日标尺锚点 */}
                      {todayOffset >= 0 && todayOffset <= totalWidth && (
                        <div
                          style={{ left: todayOffset }}
                          className="pointer-events-none absolute bottom-0 z-30 size-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-primary ring-2 ring-card"
                        />
                      )}
                    </div>
                  </div>

                  {/* 浅灰时间轴底面网格 + 主体行区域 */}
                  <div className="relative flex flex-1 flex-col">
                    {/* 时间轴背景网格层（浅灰底面衬托白色任务卡片） */}
                    <div
                      style={{ left: "var(--gantt-left)", width: totalWidth }}
                      className="pointer-events-none absolute top-0 bottom-0 z-0 flex bg-muted/25 dark:bg-background/60"
                    >
                      {scale === GANTT_SCALE.MONTH
                        ? monthWeeks.map((col) => (
                            <div
                              key={col.key}
                              style={{ width: col.width }}
                              className={cn(
                                "h-full shrink-0 border-r border-border/40",
                                col.alt ? "bg-muted/35" : "bg-transparent"
                              )}
                            />
                          ))
                        : days.map((day) => (
                            <div
                              key={day.key}
                              style={{ width: config.dayWidth }}
                              className={cn(
                                "h-full shrink-0 border-r",
                                day.isWeekEnd
                                  ? "border-border/65"
                                  : "border-border/30",
                                day.isToday
                                  ? "bg-primary/[0.04]"
                                  : day.isWeekendDay
                                    ? "bg-muted/50 dark:bg-muted/25"
                                    : "bg-transparent"
                              )}
                            />
                          ))}

                      {/* 今日垂直指示线 */}
                      {todayOffset >= 0 && todayOffset <= totalWidth && (
                        <div
                          style={{ left: todayOffset }}
                          className="absolute top-0 bottom-0 z-10 w-0.5 -translate-x-px bg-primary/55"
                        />
                      )}
                    </div>

                    {/* 分组与任务行（左右严格同行同步） */}
                    <div className="relative z-10 flex flex-1 flex-col">
                      {groups.map((group) => {
                        const isCollapsed = !!collapsed[group.id]
                        const groupDone = group.items.filter(
                          (i) => i.done
                        ).length
                        const groupPercent = group.items.length
                          ? Math.round((groupDone / group.items.length) * 100)
                          : 0
                        const spans = group.items
                          .map((i) => snappedSpanFor(i))
                          .filter((s): s is TodoSpan => s !== null)
                        const groupSpan: TodoSpan | null = spans.length
                          ? (() => {
                              const start = spans.reduce(
                                (min, s) => (s.start < min ? s.start : min),
                                spans[0].start
                              )
                              const end = spans.reduce(
                                (max, s) => (s.end > max ? s.end : max),
                                spans[0].end
                              )
                              return {
                                start,
                                end,
                                days: Math.max(
                                  1,
                                  differenceInCalendarDays(end, start) + 1
                                ),
                              }
                            })()
                          : null
                        const groupLeft = groupSpan
                          ? differenceInCalendarDays(
                              groupSpan.start,
                              timelineStart
                            ) * config.dayWidth
                          : 0
                        const groupWidth = groupSpan
                          ? (differenceInCalendarDays(
                              groupSpan.end,
                              groupSpan.start
                            ) +
                              1) *
                            config.dayWidth
                          : 0

                        return (
                          <div key={group.id} className="flex flex-col">
                            {/* 分组汇总行 */}
                            <div className="group/row flex h-10 shrink-0 border-b border-border/60">
                              {panelOpen && (
                                <div
                                  data-gantt-interactive="true"
                                  style={{ width: "var(--gantt-left)" }}
                                  className="sticky left-0 z-20 shrink-0 border-r border-border bg-card"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCollapsed((current) => ({
                                        ...current,
                                        [group.id]: !current[group.id],
                                      }))
                                    }
                                    className="grid h-full w-full grid-cols-[minmax(0,1fr)_4.25rem_3.25rem] items-center gap-2 bg-muted/25 px-3.5 text-left transition-colors group-hover/row:bg-muted/45"
                                  >
                                    <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-foreground">
                                      <ChevronDownIcon
                                        className={cn(
                                          "size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                                          isCollapsed && "-rotate-90"
                                        )}
                                        aria-hidden="true"
                                      />
                                      <span className="truncate">
                                        {group.name}
                                      </span>
                                      <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                                        {groupDone}/{group.items.length}
                                      </span>
                                    </span>
                                    <span />
                                    <span className="truncate text-right text-xs text-muted-foreground tabular-nums">
                                      {groupSpan ? `${groupSpan.days}天` : "—"}
                                    </span>
                                  </button>
                                </div>
                              )}

                              {/* 右侧分组括号汇总条 */}
                              <div
                                style={{ width: totalWidth }}
                                className="relative flex h-full shrink-0 items-center transition-colors group-hover/row:bg-muted/25"
                              >
                                {groupSpan && (
                                  <>
                                    <div
                                      style={{
                                        left: groupLeft,
                                        width: Math.max(16, groupWidth),
                                      }}
                                      className="pointer-events-none absolute flex items-center"
                                    >
                                      <div className="relative h-1.5 w-full rounded-xs bg-foreground/15 dark:bg-foreground/25">
                                        {groupPercent > 0 && (
                                          <div
                                            style={{
                                              width: `${groupPercent}%`,
                                            }}
                                            className="h-full rounded-xs bg-foreground/70 dark:bg-foreground/80"
                                          />
                                        )}
                                        <span className="absolute top-0 left-0 h-2.5 w-1 rounded-b-xs bg-foreground/60 dark:bg-foreground/75" />
                                        <span className="absolute top-0 right-0 h-2.5 w-1 rounded-b-xs bg-foreground/60 dark:bg-foreground/75" />
                                      </div>
                                    </div>
                                    <span
                                      style={{
                                        left:
                                          groupLeft +
                                          Math.max(16, groupWidth) +
                                          8,
                                      }}
                                      className="pointer-events-none absolute text-xs font-medium text-muted-foreground tabular-nums"
                                    >
                                      {groupSpan.days}天
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* 分组内任务行（min-h-0 让 0fr 真正收起至 0px，overflow-clip 保留 sticky left-0） */}
                            <div
                              className={cn(
                                "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                                isCollapsed
                                  ? "grid-rows-[0fr] opacity-0"
                                  : "grid-rows-[1fr] opacity-100"
                              )}
                            >
                              <div className="min-h-0 overflow-clip">
                                {group.items.map((todo) => {
                                  const meta = statusMetaFor(todo, today)
                                  const baseSpan = spanFor(todo)
                                  const snappedSpan = snappedSpanFor(todo)
                                  const priority = priorityMap.get(
                                    todo.priority
                                  )
                                  const barColor =
                                    priority?.color ?? FALLBACK_BAR_COLOR
                                  const prog = progressFor(todo)
                                  const isDraggingThis =
                                    drag?.todo.id === todo.id
                                  const isHighlighted =
                                    highlightedId === todo.id
                                  const stepsDone = todo.steps.filter(
                                    (s) => s.done
                                  ).length

                                  const baseLeft = baseSpan
                                    ? differenceInCalendarDays(
                                        baseSpan.start,
                                        timelineStart
                                      ) * config.dayWidth
                                    : 0
                                  const snapLeft = snappedSpan
                                    ? differenceInCalendarDays(
                                        snappedSpan.start,
                                        timelineStart
                                      ) * config.dayWidth
                                    : 0
                                  const snapWidth = snappedSpan
                                    ? Math.max(
                                        config.dayWidth,
                                        snappedSpan.days * config.dayWidth
                                      )
                                    : 0
                                  const isMovingThis =
                                    isDraggingThis && drag?.kind === "move"
                                  const isShort = snapWidth < 110

                                  return (
                                    <div
                                      key={todo.id}
                                      className="group/row flex h-12 shrink-0 border-b border-border/45"
                                    >
                                      {/* 左侧粘性任务行（双击行可定位到时间轴） */}
                                      {panelOpen && (
                                        <div
                                          data-gantt-interactive="true"
                                          style={{ width: "var(--gantt-left)" }}
                                          className="sticky left-0 z-20 shrink-0 border-r border-border bg-card"
                                        >
                                          <div
                                            onDoubleClick={(event) => {
                                              if (
                                                !baseSpan ||
                                                (
                                                  event.target as HTMLElement
                                                ).closest(
                                                  "[data-slot='checkbox']"
                                                )
                                              ) {
                                                return
                                              }
                                              locateTodo(todo)
                                            }}
                                            className="grid h-full grid-cols-[minmax(0,1fr)_4.25rem_3.25rem] items-center gap-2 pr-3.5 pl-7 transition-colors group-hover/row:bg-muted/40"
                                          >
                                            <div className="flex min-w-0 items-center gap-2">
                                              <Checkbox
                                                aria-label={`${todo.done ? "取消完成" : "完成"}：${todo.title}`}
                                                checked={todo.done}
                                                onCheckedChange={(done) =>
                                                  onToggleDone(
                                                    todo,
                                                    Boolean(done)
                                                  )
                                                }
                                              />

                                              <button
                                                type="button"
                                                onClick={() =>
                                                  onSelectTodo(todo)
                                                }
                                                className={cn(
                                                  "min-w-0 truncate text-left text-sm transition-colors hover:text-foreground",
                                                  todo.done
                                                    ? "text-muted-foreground line-through"
                                                    : "text-foreground"
                                                )}
                                                title={todo.title}
                                              >
                                                {todo.title}
                                              </button>

                                              {todo.steps.length > 0 && (
                                                <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
                                                  <ListChecksIcon
                                                    className="size-3.5"
                                                    aria-hidden="true"
                                                  />
                                                  {stepsDone}/
                                                  {todo.steps.length}
                                                </span>
                                              )}
                                            </div>

                                            <div className="min-w-0">
                                              <Badge variant={meta.variant}>
                                                {meta.label}
                                              </Badge>
                                            </div>

                                            <span
                                              className={cn(
                                                "truncate text-right text-xs tabular-nums",
                                                snappedSpan
                                                  ? "text-muted-foreground"
                                                  : "text-muted-foreground/60"
                                              )}
                                            >
                                              {snappedSpan
                                                ? `${snappedSpan.days}天`
                                                : "未排期"}
                                            </span>
                                          </div>
                                        </div>
                                      )}

                                      {/* 右侧时间轴任务条行 */}
                                      <div
                                        style={{ width: totalWidth }}
                                        className="relative flex h-full shrink-0 items-center transition-colors group-hover/row:bg-foreground/[0.02]"
                                      >
                                        {!baseSpan || !snappedSpan ? (
                                          <button
                                            type="button"
                                            data-gantt-interactive="true"
                                            aria-label={`为「${todo.title}」点击时间轴排期`}
                                            className="group/unscheduled relative flex h-full w-full items-center text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                            onClick={(event) => {
                                              const rect =
                                                event.currentTarget.getBoundingClientRect()
                                              onReschedule(
                                                todo,
                                                datesFromClick(
                                                  event.clientX,
                                                  rect.left
                                                )
                                              )
                                            }}
                                          >
                                            <span
                                              style={{
                                                left: Math.max(
                                                  12,
                                                  todayOffset - 72
                                                ),
                                              }}
                                              className="pointer-events-none absolute inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border bg-card/95 px-2.5 py-1 text-xs text-muted-foreground opacity-0 shadow-xs transition-opacity group-hover/unscheduled:opacity-100 group-focus-visible/unscheduled:opacity-100"
                                            >
                                              <CalendarPlusIcon
                                                className="size-3.5"
                                                aria-hidden="true"
                                              />
                                              点击时间轴任意位置快速排期
                                            </span>
                                          </button>
                                        ) : (
                                          <div className="group/bar-wrap relative flex h-full w-full items-center">
                                            {/* 拖拽移动时的网格吸附落点虚线框与实时日期浮标平滑显隐 */}
                                            <AnimatePresence>
                                              {isMovingThis && (
                                                <motion.div
                                                  key="snap-ghost"
                                                  initial={{ opacity: 0 }}
                                                  animate={{ opacity: 1 }}
                                                  exit={{ opacity: 0 }}
                                                  transition={HUD_TRANSITION}
                                                  style={{
                                                    left: snapLeft,
                                                    width: snapWidth,
                                                  }}
                                                  className="pointer-events-none absolute h-9 rounded-lg border border-dashed border-foreground/35 bg-card/60"
                                                />
                                              )}
                                              {isDraggingThis && (
                                                <motion.div
                                                  key="drag-hud"
                                                  initial={{ opacity: 0, y: 4 }}
                                                  animate={{ opacity: 1, y: 0 }}
                                                  exit={{ opacity: 0, y: 4 }}
                                                  transition={HUD_TRANSITION}
                                                  style={{
                                                    left:
                                                      snapLeft + snapWidth / 2,
                                                  }}
                                                  className="pointer-events-none absolute -top-6 z-30 -translate-x-1/2 rounded-md bg-foreground px-2 py-0.5 text-xs font-medium whitespace-nowrap text-background tabular-nums"
                                                >
                                                  {format(
                                                    snappedSpan.start,
                                                    "MM/dd"
                                                  )}{" "}
                                                  →{" "}
                                                  {format(
                                                    snappedSpan.end,
                                                    "MM/dd"
                                                  )}{" "}
                                                  ({snappedSpan.days}天)
                                                </motion.div>
                                              )}
                                            </AnimatePresence>

                                            {/* Notion / Linear 白色质感卡片任务条 */}
                                            <div
                                              data-gantt-interactive="true"
                                              style={{
                                                left: isMovingThis
                                                  ? baseLeft
                                                  : snapLeft,
                                                width: snapWidth,
                                              }}
                                              onPointerDown={(event) =>
                                                startDrag(
                                                  event,
                                                  todo,
                                                  baseSpan,
                                                  "move",
                                                  event.currentTarget
                                                )
                                              }
                                              onClick={() => {
                                                if (!didDragRef.current)
                                                  onSelectTodo(todo)
                                              }}
                                              className={cn(
                                                "group/bar absolute flex h-9 cursor-grab items-center overflow-hidden rounded-lg border border-border/90 bg-card shadow-xs transition-colors hover:border-foreground/25 active:cursor-grabbing",
                                                todo.done && "opacity-65",
                                                isDraggingThis &&
                                                  "z-20 border-foreground/35 ring-2 ring-ring/40",
                                                isHighlighted &&
                                                  !isDraggingThis &&
                                                  "border-primary/60 ring-2 ring-primary/35"
                                              )}
                                            >
                                              {/* 底部精致进度条（按优先级色展示完成进度） */}
                                              {prog > 0 && (
                                                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-muted">
                                                  <div
                                                    style={{
                                                      width: `${prog}%`,
                                                      backgroundColor: barColor,
                                                    }}
                                                    className="h-full"
                                                  />
                                                </div>
                                              )}

                                              {/* 左侧拖拽拉伸把手 */}
                                              <div
                                                data-gantt-interactive="true"
                                                onPointerDown={(event) =>
                                                  startDrag(
                                                    event,
                                                    todo,
                                                    baseSpan,
                                                    "resize-start",
                                                    null
                                                  )
                                                }
                                                className="group/handle absolute inset-y-0 left-0 z-20 flex w-3 cursor-ew-resize items-center justify-center"
                                              >
                                                <span className="h-4 w-1 rounded-full bg-muted-foreground/45 opacity-0 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/bar:opacity-100 group-hover/handle:bg-foreground motion-reduce:transition-none" />
                                              </div>

                                              {/* 卡片内容：内置优先级彩色竖条 + 标题 + 步骤数 + 进度 */}
                                              {!isShort ? (
                                                <div className="relative z-10 flex min-w-0 flex-1 items-center justify-between gap-2 px-3 text-xs">
                                                  <div className="flex min-w-0 items-center gap-2">
                                                    <span
                                                      aria-hidden="true"
                                                      style={{
                                                        backgroundColor:
                                                          barColor,
                                                      }}
                                                      className="h-4 w-1 shrink-0 rounded-full"
                                                    />
                                                    {todo.done && (
                                                      <CheckIcon
                                                        className="size-3.5 shrink-0 text-muted-foreground"
                                                        aria-hidden="true"
                                                      />
                                                    )}
                                                    <span
                                                      className={cn(
                                                        "truncate font-medium",
                                                        todo.done
                                                          ? "text-muted-foreground line-through"
                                                          : "text-foreground"
                                                      )}
                                                    >
                                                      {todo.title}
                                                    </span>
                                                  </div>

                                                  <div className="flex shrink-0 items-center gap-2 text-muted-foreground tabular-nums">
                                                    {todo.steps.length > 0 && (
                                                      <span className="inline-flex items-center gap-0.5">
                                                        <ListChecksIcon
                                                          className="size-3.5"
                                                          aria-hidden="true"
                                                        />
                                                        {stepsDone}/
                                                        {todo.steps.length}
                                                      </span>
                                                    )}
                                                    {prog > 0 && prog < 100 && (
                                                      <span>{prog}%</span>
                                                    )}
                                                  </div>
                                                </div>
                                              ) : (
                                                <div className="relative z-10 flex w-full items-center justify-center px-2">
                                                  <span
                                                    aria-hidden="true"
                                                    style={{
                                                      backgroundColor: barColor,
                                                    }}
                                                    className="h-4 w-1 rounded-full"
                                                  />
                                                </div>
                                              )}

                                              {/* 右侧拖拽拉伸把手 */}
                                              <div
                                                data-gantt-interactive="true"
                                                onPointerDown={(event) =>
                                                  startDrag(
                                                    event,
                                                    todo,
                                                    baseSpan,
                                                    "resize-end",
                                                    null
                                                  )
                                                }
                                                className="group/handle absolute inset-y-0 right-0 z-20 flex w-3 cursor-ew-resize items-center justify-center"
                                              >
                                                <span className="h-4 w-1 rounded-full bg-muted-foreground/45 opacity-0 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/bar:opacity-100 group-hover/handle:bg-foreground motion-reduce:transition-none" />
                                              </div>
                                            </div>

                                            {/* 悬停时在右侧清晰显示起止日期（短条常驻标题 + 悬停补日期） */}
                                            {!isDraggingThis && (
                                              <div
                                                style={{
                                                  left:
                                                    snapLeft + snapWidth + 8,
                                                }}
                                                className="pointer-events-none absolute z-10 flex items-center gap-2 text-xs tabular-nums"
                                              >
                                                {isShort && (
                                                  <button
                                                    type="button"
                                                    data-gantt-interactive="true"
                                                    onClick={() =>
                                                      onSelectTodo(todo)
                                                    }
                                                    className="pointer-events-auto max-w-40 truncate font-medium text-foreground hover:underline"
                                                  >
                                                    {todo.title}
                                                  </button>
                                                )}
                                                <span className="rounded-md border border-border/80 bg-card/95 px-1.5 py-0.5 whitespace-nowrap text-muted-foreground opacity-0 shadow-xs transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/bar-wrap:opacity-100 motion-reduce:transition-none">
                                                  {formatRangeLabel(
                                                    snappedSpan
                                                  )}
                                                </span>
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          </div>
                        )
                      })}

                      {/* 底部快捷新增行：点击右侧时间轴任意日期格可直接带日期新建待办 */}
                      <div className="flex h-11 shrink-0 border-b border-border/45">
                        {panelOpen && (
                          <div
                            data-gantt-interactive="true"
                            style={{ width: "var(--gantt-left)" }}
                            className="sticky left-0 z-20 shrink-0 border-r border-border bg-card"
                          >
                            <button
                              type="button"
                              onClick={() => onCreateTask()}
                              className="flex h-full w-full items-center gap-1.5 pr-3.5 pl-7 text-xs text-muted-foreground transition-colors hover:bg-muted/35 hover:text-foreground"
                            >
                              <PlusIcon
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              新增待办
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          data-gantt-interactive="true"
                          aria-label="点击时间轴日期新建待办"
                          style={{ width: totalWidth }}
                          onClick={(event) => {
                            const rect =
                              event.currentTarget.getBoundingClientRect()
                            onCreateTask(
                              datesFromClick(event.clientX, rect.left)
                            )
                          }}
                          className="group/add relative flex h-full shrink-0 items-center text-left transition-colors hover:bg-foreground/[0.02]"
                        >
                          <span
                            style={{ left: Math.max(12, todayOffset - 72) }}
                            className="pointer-events-none absolute inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border bg-card/95 px-2.5 py-1 text-xs text-muted-foreground opacity-0 shadow-xs transition-opacity group-hover/add:opacity-100"
                          >
                            <PlusIcon className="size-3.5" aria-hidden="true" />
                            点击时间轴任意日期新建待办
                          </span>
                        </button>
                      </div>

                      {/* 底部空白延伸层：左栏贯通到底，右侧点击空白日期可直接新建待办 */}
                      <div className="flex flex-1">
                        {panelOpen && (
                          <div
                            style={{ width: "var(--gantt-left)" }}
                            className="sticky left-0 z-20 shrink-0 border-r border-border bg-card"
                          />
                        )}
                        <div
                          style={{ width: totalWidth }}
                          onClick={(event) => {
                            if (didPanRef.current) return
                            const rect =
                              event.currentTarget.getBoundingClientRect()
                            onCreateTask(
                              datesFromClick(event.clientX, rect.left)
                            )
                          }}
                          className="shrink-0 cursor-cell"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </TooltipProvider>
  )
}
