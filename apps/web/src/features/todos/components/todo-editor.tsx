import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from "react"
import { Link } from "react-router"
import {
  addDays,
  differenceInCalendarDays,
  endOfWeek,
  format,
  parseISO,
} from "date-fns"
import { zhCN } from "date-fns/locale"
import type { DateRange } from "react-day-picker"
import {
  CalendarIcon,
  CheckIcon,
  InboxIcon,
  ListChecksIcon,
  ListTodoIcon,
  MailIcon,
  PlusIcon,
  TagIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import {
  todoSchema,
  formatTime,
  type Todo,
} from "@/features/workbench/model/model"
import { useWorkbench } from "@/features/workbench/model/store"
import {
  SHEET_SHELL,
  SHEET_FOOTER,
} from "@/features/settings/components/sections/sheet-parts"
import { cn } from "@/lib/utils"
import { INBOX_ID } from "../model/task-rules"
import { createTodo, updateTodo, useTodos } from "../model/store"
import { useToday } from "../hooks/use-today"

/** 格式化计划与截止日期区间为紧凑胶囊文案。 */
function formatSchedulePill(planned: string | null, due: string) {
  const startText = planned ?? (due || null)
  const endText = (due || null) ?? planned
  if (!startText || !endText) return null
  const a = parseISO(startText)
  const b = parseISO(endText)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null
  const start = a <= b ? a : b
  const end = a <= b ? b : a
  const days = Math.max(1, differenceInCalendarDays(end, start) + 1)
  const s = format(start, "M/d")
  const e = format(end, "M/d")
  return s === e ? `${s} (1天)` : `${s} → ${e} (${days}天)`
}

/** 构造日历范围选择器的选中区间。 */
function dateRangeFrom(planned: string | null, due: string): DateRange | undefined {
  const startText = planned ?? (due || null)
  const endText = (due || null) ?? planned
  if (!startText) return undefined
  const from = parseISO(startText)
  if (Number.isNaN(from.getTime())) return undefined
  const to = endText ? parseISO(endText) : undefined
  if (to && !Number.isNaN(to.getTime())) {
    return from <= to ? { from, to } : { from: to, to: from }
  }
  return { from }
}

/** 轻量文档式待办编辑抽屉：保持 Sheet 常驻以完整触发入场滑入与退场滑出动效。 */
export function TodoEditor({
  open,
  todo,
  revision = 0,
  listId,
  defaults,
  onClose,
  onReload,
}: {
  open: boolean
  todo?: Todo | "new" | null
  revision?: number
  listId: string
  defaults?: Partial<Todo>
  onReload: () => void
  onClose: () => void
}) {
  const { busyIds } = useTodos()
  // 关闭滑出动画期间保留上一次渲染的待办对象，避免内容在退场瞬间闪空。
  const [rendered, setRendered] = useState<Todo | "new" | null>(todo ?? null)
  if (open && todo && todo !== rendered) {
    setRendered(todo)
  }

  const currentTodo = rendered && rendered !== "new" ? rendered : undefined
  const pending =
    busyIds.includes("import") ||
    busyIds.includes(currentTodo?.id ?? "task:create")

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onClose()
      }}
    >
      <SheetContent
        className={SHEET_SHELL}
        style={{ "--sheet-width": "680px" } as CSSProperties}
        showCloseButton={false}
        aria-describedby={undefined}
      >
        {rendered && (
          <TodoEditorBody
            key={`${rendered === "new" ? "new" : rendered.id}:${revision}`}
            todo={currentTodo}
            listId={listId}
            defaults={defaults}
            pending={pending}
            onClose={onClose}
            onReload={onReload}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

/** 抽屉内部表单主体：按待办 ID 与版本号独立重置草稿状态。 */
function TodoEditorBody({
  todo,
  listId,
  defaults,
  pending,
  onClose,
  onReload,
}: {
  todo?: Todo
  listId: string
  defaults?: Partial<Todo>
  pending: boolean
  onReload: () => void
  onClose: () => void
}) {
  const id = useId()
  const today = useToday()
  const noteRef = useRef<HTMLTextAreaElement>(null)
  // 后台刷新不能为尚未重载的草稿换用新版本号。
  const [editingTodo] = useState(todo)
  const { data } = useWorkbench()

  const [title, setTitle] = useState(todo?.title ?? "")
  const [note, setNote] = useState(todo?.note ?? "")
  const [list, setList] = useState(todo?.listId ?? defaults?.listId ?? listId)
  const [planned, setPlanned] = useState(
    todo ? todo.plannedFor : (defaults?.plannedFor ?? null)
  )
  const [due, setDue] = useState(
    todo ? (todo.dueDate ?? "") : (defaults?.dueDate ?? "")
  )
  const [priority, setPriority] = useState(
    String(todo?.priority ?? defaults?.priority ?? 4)
  )
  const [tagList, setTagList] = useState<string[]>(todo?.tags ?? [])
  const [tagInput, setTagInput] = useState("")
  const [steps, setSteps] = useState(todo?.steps ?? [])
  const [stepTitle, setStepTitle] = useState("")
  const [done, setDone] = useState(todo?.done ?? false)
  const [calendarOpen, setCalendarOpen] = useState(false)

  const activePriority = data.todoPriorities.find(
    (item) => String(item.value) === priority
  )
  const activeList = data.todoLists.find((item) => item.id === list)
  const stepsDone = steps.filter((step) => step.done).length
  const stepPercent = steps.length
    ? Math.round((stepsDone / steps.length) * 100)
    : 0
  const scheduleLabel = formatSchedulePill(planned, due)
  const selectedRange = dateRangeFrom(planned, due)

  /** 追加一条子步骤。 */
  const addStep = () => {
    const trimmed = stepTitle.trim()
    if (!trimmed || steps.length >= 50) return
    setSteps((current) => [
      ...current,
      { id: crypto.randomUUID(), title: trimmed, done: false },
    ])
    setStepTitle("")
  }

  /** 将输入框内的文本拆分为去重标签并加入胶囊列表。 */
  const commitTagInput = (raw: string) => {
    const incoming = raw
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean)
    if (!incoming.length) return
    setTagList((current) => [...new Set([...current, ...incoming])])
    setTagInput("")
  }

  /** 一键应用快捷排期预设。 */
  const applyDatePreset = (start: Date, end: Date) => {
    setPlanned(format(start, "yyyy-MM-dd"))
    setDue(format(end, "yyyy-MM-dd"))
    setCalendarOpen(false)
  }

  /** 校验完整草稿后提交服务端；未回车提交的步骤与标签输入会自动并入。 */
  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (pending) return
    if (!data.todoLists.some((record) => record.id === list)) {
      toast.error("请选择有效的清单。")
      return
    }
    const finalSteps =
      stepTitle.trim() && steps.length < 50
        ? [
            ...steps,
            { id: crypto.randomUUID(), title: stepTitle.trim(), done: false },
          ]
        : steps
    const extraTags = tagInput
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean)
    const finalTags = [...new Set([...tagList, ...extraTags])]

    const parsed = todoSchema.safeParse({
      ...(editingTodo ?? {
        id: crypto.randomUUID(),
        done: false,
        createdAt: new Date().toISOString(),
      }),
      title,
      note: note.trim(),
      listId: list,
      dueDate: due || null,
      plannedFor: planned,
      priority: Number(priority),
      tags: finalTags,
      steps: finalSteps,
    })
    if (!parsed.success) {
      toast.error(parsed.error.issues[0].message)
      return
    }
    const changes = {
      title: parsed.data.title,
      note: parsed.data.note,
      listId: parsed.data.listId,
      dueDate: parsed.data.dueDate,
      plannedFor: parsed.data.plannedFor,
      priority: parsed.data.priority,
      tags: parsed.data.tags,
      steps: parsed.data.steps,
      done,
    }
    if (
      editingTodo
        ? await updateTodo(editingTodo, changes)
        : await createTodo(changes)
    ) {
      if (!todo) toast.success("待办已添加")
      onClose()
    }
  }

  /** 支持 ⌘+Enter / Ctrl+Enter 快捷保存。 */
  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault()
      void submit()
    }
  }

  const todayDate = parseISO(today)

  return (
    <>
        {/* 顶栏：轻量上下文标题 + 原邮件入口 + 关闭 */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-6 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            {activePriority && (
              <span
                aria-hidden="true"
                style={{ backgroundColor: activePriority.color }}
                className="size-2 shrink-0 rounded-full"
              />
            )}
            <SheetTitle className="text-sm font-medium text-muted-foreground">
              {todo ? "待办详情" : "新建待办"}
            </SheetTitle>
            {todo && (
              <>
                <span
                  aria-hidden="true"
                  className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
                />
                <span className="truncate text-xs text-muted-foreground tabular-nums">
                  {formatTime(todo.createdAt)}
                </span>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {todo?.source && (
              <Button
                type="button"
                nativeButton={false}
                variant="ghost"
                size="sm"
                render={
                  <Link
                    to={`/mail?message=${encodeURIComponent(todo.source.id)}`}
                  />
                }
              >
                <MailIcon aria-hidden="true" />
                原邮件
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭待办详情"
              onClick={onClose}
              disabled={pending}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </div>
        </div>

        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={submit}
          onKeyDown={handleFormKeyDown}
          noValidate
        >
          <ScrollArea className="min-h-0 flex-1">
            <fieldset
              disabled={pending}
              className="flex flex-col gap-5 px-6 py-6"
            >
              {/* 文档式主内容区：一键完成圆圈 + 无框大标题 + 无缝备注 */}
              <div className="flex flex-col gap-2">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    aria-label={done ? "取消完成" : "标记已完成"}
                    onClick={() => setDone((current) => !current)}
                    className={cn(
                      "mt-1 inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors outline-none active:scale-95 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                      done
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-muted-foreground/45 bg-transparent hover:border-foreground/70"
                    )}
                  >
                    <AnimatePresence initial={false}>
                      {done && (
                        <motion.span
                          key="done-check"
                          initial={{ opacity: 0, scale: 0.85 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.85 }}
                          transition={{
                            duration: 0.15,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="inline-flex items-center justify-center"
                        >
                          <CheckIcon className="size-3.5" aria-hidden="true" />
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </button>
                  <input
                    id={`${id}-title`}
                    aria-label="待办标题"
                    placeholder="输入待办标题…"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.metaKey &&
                        !event.ctrlKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault()
                        noteRef.current?.focus()
                      }
                    }}
                    maxLength={200}
                    required
                    autoFocus
                    className={cn(
                      "min-w-0 flex-1 bg-transparent text-lg font-semibold tracking-tight outline-none placeholder:text-muted-foreground/50",
                      done
                        ? "text-muted-foreground line-through"
                        : "text-foreground"
                    )}
                  />
                </div>

                <div className="pl-8">
                  <textarea
                    ref={noteRef}
                    id={`${id}-note`}
                    aria-label="待办备注"
                    placeholder="添加备注或详细说明…"
                    value={note}
                    maxLength={2000}
                    rows={3}
                    onChange={(event) => setNote(event.target.value)}
                    className="w-full resize-none bg-transparent text-sm leading-relaxed text-foreground/90 outline-none placeholder:text-muted-foreground/50"
                  />
                </div>
              </div>

              {/* 一行紧凑交互胶囊属性条：优先级 + 区间日历排期 + 所属清单 */}
              <div className="flex flex-wrap items-center gap-2">
                {/* 优先级胶囊 */}
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label="选择优先级"
                      />
                    }
                  >
                    {activePriority && (
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: activePriority.color }}
                        className="size-2 shrink-0 rounded-full"
                      />
                    )}
                    <span>{activePriority?.name ?? "优先级"}</span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {data.todoPriorities.map((option) => (
                      <DropdownMenuItem
                        key={option.value}
                        onClick={() => setPriority(String(option.value))}
                      >
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: option.color }}
                          className="size-2 shrink-0 rounded-full"
                        />
                        <span className="flex-1">{option.name}</span>
                        {String(option.value) === priority && (
                          <CheckIcon aria-hidden="true" />
                        )}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* 单日历区间排期胶囊 */}
                <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                  <PopoverTrigger
                    render={
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label="设置排期"
                      />
                    }
                  >
                    <CalendarIcon aria-hidden="true" />
                    <span className="tabular-nums">
                      {scheduleLabel ?? "设置排期"}
                    </span>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-fit">
                    <div className="flex items-center justify-between gap-1 border-b border-border/60 pb-2">
                      {(
                        [
                          {
                            label: "今天",
                            onClick: () =>
                              applyDatePreset(todayDate, todayDate),
                          },
                          {
                            label: "明天",
                            onClick: () => {
                              const tomorrow = addDays(todayDate, 1)
                              applyDatePreset(tomorrow, tomorrow)
                            },
                          },
                          {
                            label: "三天内",
                            onClick: () =>
                              applyDatePreset(todayDate, addDays(todayDate, 2)),
                          },
                          {
                            label: "本周",
                            onClick: () =>
                              applyDatePreset(
                                todayDate,
                                endOfWeek(todayDate, { weekStartsOn: 1 })
                              ),
                          },
                        ] as const
                      ).map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={preset.onClick}
                          className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {preset.label}
                        </button>
                      ))}
                      {(planned || due) && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlanned(null)
                            setDue("")
                            setCalendarOpen(false)
                          }}
                          className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <Calendar
                      mode="range"
                      locale={zhCN}
                      selected={selectedRange}
                      defaultMonth={selectedRange?.from ?? todayDate}
                      className="mx-auto"
                      onSelect={(range) => {
                        if (!range?.from) {
                          setPlanned(null)
                          setDue("")
                          return
                        }
                        const startStr = format(range.from, "yyyy-MM-dd")
                        const endStr = range.to
                          ? format(range.to, "yyyy-MM-dd")
                          : startStr
                        setPlanned(startStr)
                        setDue(endStr)
                      }}
                    />
                  </PopoverContent>
                </Popover>

                {/* 所属清单胶囊（仅存在多个清单时展示，单清单时不占位置） */}
                {data.todoLists.length > 1 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label="选择所属清单"
                        />
                      }
                    >
                      {activeList?.id === INBOX_ID ? (
                        <InboxIcon aria-hidden="true" />
                      ) : (
                        <ListTodoIcon aria-hidden="true" />
                      )}
                      <span>{activeList?.name ?? "清单"}</span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {data.todoLists.map((record) => (
                        <DropdownMenuItem
                          key={record.id}
                          onClick={() => setList(record.id)}
                        >
                          {record.id === INBOX_ID ? (
                            <InboxIcon aria-hidden="true" />
                          ) : (
                            <ListTodoIcon aria-hidden="true" />
                          )}
                          <span className="flex-1">{record.name}</span>
                          {record.id === list && (
                            <CheckIcon aria-hidden="true" />
                          )}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>

              {/* 轻盈行内标签区（无厚重外框） */}
              <div className="flex flex-wrap items-center gap-1.5">
                <TagIcon
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <AnimatePresence initial={false}>
                  {tagList.map((tag) => (
                    <motion.span
                      key={tag}
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{
                        duration: 0.15,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="inline-flex"
                    >
                      <Badge variant="outline" className="gap-1">
                        <span>{tag}</span>
                        <button
                          type="button"
                          aria-label={`移除标签：${tag}`}
                          onClick={() =>
                            setTagList((current) =>
                              current.filter((item) => item !== tag)
                            )
                          }
                          className="inline-flex items-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <XIcon className="size-3" aria-hidden="true" />
                        </button>
                      </Badge>
                    </motion.span>
                  ))}
                </AnimatePresence>
                <input
                  id={`${id}-tags`}
                  aria-label="添加标签"
                  value={tagInput}
                  maxLength={40}
                  placeholder={tagList.length ? "+ 标签" : "添加标签…"}
                  onChange={(event) => {
                    const next = event.target.value
                    if (/[,，]/.test(next)) {
                      commitTagInput(next)
                    } else {
                      setTagInput(next)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault()
                      if (tagInput.trim()) commitTagInput(tagInput)
                    } else if (
                      event.key === "Backspace" &&
                      !tagInput &&
                      tagList.length > 0
                    ) {
                      setTagList((current) => current.slice(0, -1))
                    }
                  }}
                  onBlur={() => {
                    if (tagInput.trim()) commitTagInput(tagInput)
                  }}
                  className="min-w-20 flex-1 bg-transparent py-0.5 text-xs text-foreground outline-none placeholder:text-muted-foreground/60"
                />
              </div>

              <Separator />

              {/* 子步骤清单：行内编辑、回车即增、有步骤时展示进度条 */}
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <ListChecksIcon className="size-3.5" aria-hidden="true" />
                    <span>子步骤</span>
                  </div>
                  {steps.length > 0 && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {stepsDone}/{steps.length} ({stepPercent}%)
                    </span>
                  )}
                </div>

                <AnimatePresence initial={false}>
                  {steps.length > 0 && (
                    <motion.div
                      key="step-progress"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{
                        duration: 0.15,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                    >
                      <Progress
                        aria-label="步骤完成进度"
                        value={stepPercent}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="flex flex-col gap-1">
                  <AnimatePresence initial={false}>
                    {steps.map((step, index) => (
                      <motion.div
                        key={step.id}
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, x: -8 }}
                        transition={{
                          duration: 0.15,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className="group/step flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/40"
                      >
                        <Checkbox
                          aria-label={`完成步骤：${step.title}`}
                          checked={step.done}
                          onCheckedChange={(checked) =>
                            setSteps((current) =>
                              current.map((item) =>
                                item.id === step.id
                                  ? { ...item, done: Boolean(checked) }
                                  : item
                              )
                            )
                          }
                        />
                        <input
                          aria-label={`步骤 ${index + 1}`}
                          placeholder="请输入步骤内容"
                          value={step.title}
                          maxLength={200}
                          onChange={(event) =>
                            setSteps((current) =>
                              current.map((item) =>
                                item.id === step.id
                                  ? { ...item, title: event.target.value }
                                  : item
                              )
                            )
                          }
                          className={cn(
                            "min-w-0 flex-1 bg-transparent text-sm outline-none",
                            step.done
                              ? "text-muted-foreground line-through"
                              : "text-foreground"
                          )}
                        />
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`删除步骤 ${index + 1}`}
                          onClick={() =>
                            setSteps((current) =>
                              current.filter((item) => item.id !== step.id)
                            )
                          }
                          className="opacity-0 transition-opacity group-hover/step:opacity-100 focus-visible:opacity-100"
                        >
                          <Trash2Icon aria-hidden="true" />
                        </Button>
                      </motion.div>
                    ))}
                  </AnimatePresence>

                  {/* 行内快捷新增步骤 */}
                  <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-muted-foreground focus-within:bg-muted/35">
                    <PlusIcon className="size-4 shrink-0" aria-hidden="true" />
                    <input
                      aria-label="新增步骤"
                      value={stepTitle}
                      maxLength={200}
                      placeholder="添加子步骤，按 Enter 确认…"
                      onChange={(event) => setStepTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault()
                          addStep()
                        }
                      }}
                      className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/60"
                    />
                    {stepTitle.trim() && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={steps.length >= 50}
                        onClick={addStep}
                      >
                        添加
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </fieldset>
          </ScrollArea>

          <div className={cn(SHEET_FOOTER, "justify-end")}>
            {todo &&
              data.todos.some(
                (latest) =>
                  latest.id === todo.id &&
                  latest.version !== editingTodo?.version
              ) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onReload}
                  disabled={pending}
                >
                  重新载入
                </Button>
              )}
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={pending}
            >
              取消
            </Button>
            <Button type="submit" disabled={pending}>
              {todo ? "保存修改" : "创建待办"}
              <Kbd className="ml-1 bg-primary-foreground/15 text-primary-foreground">
                ⌘↵
              </Kbd>
            </Button>
          </div>
        </form>
    </>
  )
}
