import { useEffect, useMemo, useState, type FormEvent } from "react"
import { activateResource } from "@/lib/requests/invalidation"
import { Link, useSearchParams } from "react-router"
import {
  CalendarDaysIcon,
  ChartGanttIcon,
  InboxIcon,
  ListTodoIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  MoreHorizontalIcon,
  Settings2Icon,
  ListChecksIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import type { PaginationState } from "@tanstack/react-table"
import { cn } from "@/lib/utils"
import { useTaskPage } from "../hooks/use-task-page"
import { todoApi } from "../api/api"
import type { ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"
import type { DataGridFeatures } from "@/components/reui/data-grid/data-grid"
import { Badge } from "@/components/reui/badge"
import { RuleFilters } from "@/components/shared/rule-filters"
import { createFilterQuery } from "@/components/reui/filters/filters-query"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Choice,
  EmptyState,
  WorkbenchNavigation,
  WorkbenchScreen,
} from "@/features/workbench/components/components"
import { DeleteConfirm } from "@/features/workbench/components/dialogs"
import { type Todo } from "@/features/workbench/model/model"
import {
  RecordHint,
  RecordsGrid,
} from "@/features/workbench/components/records-grid"
import { useWorkbench } from "@/features/workbench/model/store"
import { INBOX_ID, newTask } from "../model/task-rules"
import { useToday } from "../hooks/use-today"
import {
  createTodo,
  updateTodo,
  deleteTodo,
  deleteTodoList,
  deleteTodoView,
  useTodos,
  loadTodos,
  rememberTodos,
} from "../model/store"
import { TodoState } from "./todo-state"
import { TodoImport } from "./todo-import"
import { ListDialog } from "./list-dialog"
import { TodoEditor } from "./todo-editor"
import { ViewDialog, todoRuleFields } from "./view-dialog"
import { TODO_FILTER_LABELS } from "../model/filter-labels"
import { ViewIcon } from "./view-icons"
import { PriorityBadge, PriorityDialog } from "./priority-dialog"
import { PrioritySelect } from "./priority-select"
import { TodoDatePicker } from "./todo-date-picker"
import { TodoGantt } from "./todo-gantt"
import {
  compileTodoViews,
  compileTodoRule,
  queryToRule,
  viewTaskDefaults,
} from "../model/view-rules"
import type { TodoView } from "../model/configuration"

const TODO_VIEW_MODE = {
  LIST: "list",
  GANTT: "gantt",
} as const
type TodoViewMode = (typeof TODO_VIEW_MODE)[keyof typeof TODO_VIEW_MODE]

const VIEW_MODE_STORAGE_KEY = "workbench.todos.viewMode"
const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const VIEW_SWAP = { duration: 0.15, ease: REVEAL_EASE }
const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

function readStoredViewMode(): TodoViewMode {
  try {
    const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY)
    if (saved === TODO_VIEW_MODE.GANTT || saved === TODO_VIEW_MODE.LIST) {
      return saved
    }
  } catch {
    // 忽略受限存储环境，回退默认列表视图。
  }
  return TODO_VIEW_MODE.LIST
}

/** 智能视图只派生任务；清单、日期计划和截止日期保持各自含义。 */
export function Todos() {
  const { data } = useWorkbench()
  const { busyIds, status, userId, counts } = useTodos()
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  })
  useEffect(() => {
    const release = activateResource("todos")
    if (userId) void loadTodos()
    return release
  }, [userId])
  const [editorRevision, setEditorRevision] = useState(0)
  const today = useToday()
  const [params, setParams] = useSearchParams()
  const listId = params.get("list")
  const compiledViews = useMemo(
    () =>
      compileTodoViews(
        data.todoViews,
        data.todoLists.map((list) => list.id),
        today
      ),
    [data.todoViews, data.todoLists, today]
  )
  const selectedView =
    compiledViews.find(
      (entry) =>
        entry.view.id === params.get("view") ||
        entry.view.builtinKey === params.get("view")
    ) ?? compiledViews[0]
  const currentView = selectedView?.view
  const [editingView, setEditingView] = useState<TodoView | "new" | null>(null)
  const [prioritiesOpen, setPrioritiesOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<string | null>(null)
  const [query, setQuery] = useState(() => createFilterQuery())
  const [editing, setEditing] = useState<Todo | "new" | null>(null)
  const [newTaskDates, setNewTaskDates] = useState<{
    plannedFor: string
    dueDate: string
  } | null>(null)
  const [editingList, setEditingList] = useState<
    { id: string; name: string } | "new" | null
  >(null)
  const [deleting, setDeleting] = useState<Todo | "list" | "view" | null>(null)
  const [quickTitle, setQuickTitle] = useState("")
  const [quickPriority, setQuickPriority] = useState<string>("")
  const [quickDue, setQuickDue] = useState("")
  const [quickFocused, setQuickFocused] = useState(false)
  const [viewMode, setViewMode] = useState<TodoViewMode>(readStoredViewMode)
  const setStoredViewMode = (next: TodoViewMode) => {
    setViewMode(next)
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, next)
    } catch {
      // 忽略存储写入异常。
    }
  }
  const currentList = data.todoLists.find((list) => list.id === listId)
  const target =
    editing ?? data.todos.find((todo) => todo.id === params.get("task")) ?? null
  const title = listId
    ? (currentList?.name ?? "清单不存在")
    : (currentView?.name ?? "待办")
  const fields = todoRuleFields(data.todoLists, data.todoPriorities)
  const defaults = listId ? {} : viewTaskDefaults(currentView, today)
  const temporaryRule = useMemo(() => {
    try {
      return {
        match: compileTodoRule(queryToRule(query, false), today),
        error: null,
      }
    } catch (error) {
      return {
        match: () => false,
        error: error instanceof Error ? error.message : "筛选条件不正确",
      }
    }
  }, [query, today])
  const viewError = !listId ? selectedView?.error : undefined
  useEffect(() => {
    if (!viewError || !currentView) return
    toast.error(viewError, {
      id: "todo-view-rule",
      action: { label: "编辑视图", onClick: () => setEditingView(currentView) },
    })
    return () => {
      toast.dismiss("todo-view-rule")
    }
  }, [viewError, currentView])
  useEffect(() => {
    if (!temporaryRule.error) return
    toast.error(temporaryRule.error, {
      id: "todo-filter-rule",
      action: {
        label: "清除筛选",
        onClick: () => setQuery(createFilterQuery()),
      },
    })
    return () => {
      toast.dismiss("todo-filter-rule")
    }
  }, [temporaryRule.error])
  const queryKey = JSON.stringify({
    listId,
    viewId: currentView?.id,
    search,
    sort,
    query,
  })
  const [previousQuery, setPreviousQuery] = useState(queryKey)
  if (previousQuery !== queryKey) {
    setPreviousQuery(queryKey)
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }
  const page = useTaskPage(
    {
      pageNum: viewMode === TODO_VIEW_MODE.GANTT ? 1 : pagination.pageIndex + 1,
      pageSize: viewMode === TODO_VIEW_MODE.GANTT ? 100 : pagination.pageSize,
      viewId: currentView?.id ?? "",
      listId: listId ?? "",
      search,
      sort: sort ?? currentView?.sort ?? "due",
      ...(query.rules.length ? { filterQuery: queryToRule(query, false) } : {}),
    },
    status === "ready" && !viewError && !temporaryRule.error
  )
  const records = page.records
  const taskId = params.get("task")
  const cachedTask = data.todos.some((task) => task.id === taskId)
  useEffect(() => {
    if (!taskId || !userId || cachedTask) return
    const controller = new AbortController()
    void todoApi
      .detail(taskId, controller.signal)
      .then((task) => {
        if (!controller.signal.aborted) rememberTodos([task], userId)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          toast.error(error instanceof Error ? error.message : "待办不可用")
      })
    return () => controller.abort()
  }, [taskId, userId, cachedTask])
  const clearFilters = () => {
    setSearch("")
    setQuery(createFilterQuery())
  }
  const closeEditor = () => {
    setEditing(null)
    setNewTaskDates(null)
    const next = new URLSearchParams(params)
    next.delete("task")
    setParams(next)
  }
  const changeNavigation = (id: string) => {
    page.retry()
    setPagination((current) => ({ ...current, pageIndex: 0 }))
    setSearch("")
    setQuery(createFilterQuery())
    setSort(null)
    setParams(
      id.startsWith("view:") ? { view: id.slice(5) } : { list: id.slice(5) }
    )
  }
  /** 快捷录入也经过服务端保存，支持直接指定优先级和截止日期。 */
  const quickAdd = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const overrides: Partial<Todo> = {
        ...defaults,
        ...(quickPriority ? { priority: Number(quickPriority) } : {}),
        ...(quickDue ? { dueDate: quickDue } : {}),
      }
      const task = newTask(
        quickTitle.trim(),
        currentList?.id ?? INBOX_ID,
        overrides
      )
      const saved = await createTodo({
        title: task.title,
        listId: task.listId,
        ...overrides,
      })
      if (!saved) return
      setQuickTitle("")
      setQuickPriority("")
      setQuickDue("")
      setSearch("")
      setQuery(createFilterQuery())
      if (!listId && !selectedView?.match(saved))
        setParams({ list: saved.listId })
      toast.success("待办已添加")
    } catch {
      toast.error("请输入 1～200 字的待办内容。")
    }
  }
  const columns: ColumnDef<DataGridFeatures, Todo>[] = [
    {
      accessorKey: "title",
      header: "待办内容",
      size: 280,
      enableResizing: false,
      meta: { fillWidth: true },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Checkbox
            aria-label={`${row.original.done ? "取消完成" : "完成"}：${row.original.title}`}
            checked={row.original.done}
            disabled={busyIds.includes(row.original.id)}
            onCheckedChange={(done) => void updateTodo(row.original, { done })}
          />
          <Link
            to={`?${new URLSearchParams({ ...Object.fromEntries(params), task: row.original.id })}`}
            className={`min-w-0 truncate text-sm font-normal underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring ${row.original.done ? "text-muted-foreground line-through" : "text-foreground"}`}
          >
            {row.original.title}
          </Link>
          {row.original.tags.slice(0, 2).map((tag) => (
            <Badge key={tag} variant="outline" className="shrink-0">
              {tag}
            </Badge>
          ))}
          {row.original.tags.length > 2 && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              +{row.original.tags.length - 2}
            </span>
          )}
          {row.original.note.trim() && (
            <RecordHint label={`查看待办备注：${row.original.title}`}>
              <span>{row.original.note}</span>
            </RecordHint>
          )}
        </div>
      ),
    },
    {
      id: "status",
      header: "状态",
      size: 108,
      enableResizing: false,
      cell: ({ row }) => {
        const todo = row.original
        const stepsDone = todo.steps.filter((step) => step.done).length
        const meta = todo.done
          ? { label: "已完成", variant: "success-light" as const }
          : todo.dueDate && todo.dueDate < today
            ? { label: "已逾期", variant: "destructive-light" as const }
            : stepsDone > 0 || (todo.plannedFor && todo.plannedFor <= today)
              ? { label: "进行中", variant: "info-light" as const }
              : { label: "待办", variant: "outline" as const }
        return <Badge variant={meta.variant}>{meta.label}</Badge>
      },
    },
    {
      accessorKey: "priority",
      header: "优先级",
      size: 120,
      enableResizing: false,
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busyIds.includes(row.original.id)}
            render={
              <button
                type="button"
                aria-label={`调整优先级：${row.original.title}`}
                className="inline-flex items-center rounded-md transition-opacity outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PriorityBadge
                  priority={data.todoPriorities.find(
                    (p) => p.value === row.original.priority
                  )}
                />
              </button>
            }
          />
          <DropdownMenuContent align="start">
            {data.todoPriorities.map((option) => (
              <DropdownMenuItem
                key={option.value}
                onClick={() => {
                  if (option.value !== row.original.priority) {
                    void updateTodo(row.original, { priority: option.value })
                  }
                }}
              >
                <PriorityBadge priority={option} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
    {
      accessorKey: "dueDate",
      header: "排期",
      size: 180,
      enableResizing: false,
      cell: ({ row }) => {
        const startText = row.original.plannedFor ?? row.original.dueDate
        const endText = row.original.dueDate ?? row.original.plannedFor
        if (!startText || !endText) {
          return <span className="text-sm text-muted-foreground">—</span>
        }
        const shortDate = (value: string) =>
          value === today
            ? "今天"
            : value.startsWith(today.slice(0, 4))
              ? value.slice(5)
              : value
        const rangeLabel =
          startText === endText
            ? shortDate(endText)
            : `${shortDate(startText)} → ${shortDate(endText)}`
        const overdue =
          !row.original.done &&
          !!row.original.dueDate &&
          row.original.dueDate < today
        const isToday =
          !row.original.done &&
          (row.original.dueDate === today || row.original.plannedFor === today)
        return (
          <Badge
            className="max-w-full tabular-nums"
            title={
              startText === endText ? endText : `${startText} → ${endText}`
            }
            variant={
              overdue
                ? "destructive-light"
                : isToday
                  ? "primary-light"
                  : "outline"
            }
          >
            <CalendarDaysIcon aria-hidden="true" />
            <span className="truncate">
              {rangeLabel}
              {overdue ? " · 逾期" : ""}
            </span>
          </Badge>
        )
      },
    },
    {
      id: "steps",
      header: "步骤进度",
      size: 124,
      enableResizing: false,
      cell: ({ row }) => {
        const total = row.original.steps.length
        if (!total) {
          return <span className="text-sm text-muted-foreground">—</span>
        }
        const finished = row.original.steps.filter((step) => step.done).length
        const pct = Math.round((finished / total) * 100)
        return (
          <div className="flex items-center gap-2">
            <div className="w-12 shrink-0">
              <Progress
                aria-label={`步骤进度 ${finished}/${total}`}
                value={pct}
              />
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums">
              <ListChecksIcon className="size-3.5" aria-hidden="true" />
              {finished}/{total}
            </span>
          </div>
        )
      },
    },
    {
      accessorKey: "listId",
      header: "所属清单",
      size: 128,
      enableResizing: false,
      cell: ({ row }) => (
        <span className="block truncate text-sm text-muted-foreground">
          {data.todoLists.find((list) => list.id === row.original.listId)?.name}
        </span>
      ),
    },
    {
      id: "actions",
      header: "操作",
      size: 64,
      enableResizing: false,
      meta: { align: "center" },
      cell: ({ row }) => (
        <div className="flex items-center justify-center">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`待办操作：${row.original.title}`}
                />
              }
            >
              <MoreHorizontalIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setEditing(row.original)}>
                <PencilIcon aria-hidden="true" />
                编辑待办
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(row.original)}
              >
                <Trash2Icon aria-hidden="true" />
                删除待办
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ]
  return (
    <>
      <WorkbenchNavigation
        title="待办清单"
        activeItem={listId ? `list:${listId}` : `view:${currentView?.id ?? ""}`}
        onItemChange={changeNavigation}
        sections={[
          {
            id: "views",
            title: "智能视图",
            action: (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="新建视图"
                disabled={status !== "ready"}
                onClick={() => setEditingView("new")}
              >
                <PlusIcon aria-hidden="true" />
              </Button>
            ),
            items: compiledViews.map(({ view, error }) => ({
              id: `view:${view.id}`,
              label: view.name,
              icon: <ViewIcon name={view.icon} />,
              ...(error ? {} : { badge: counts[`view:${view.id}`] ?? 0 }),
            })),
          },
          {
            id: "lists",
            title: "清单",
            action: (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="新建清单"
                title="新建清单"
                disabled={status !== "ready"}
                onClick={() => setEditingList("new")}
              >
                <PlusIcon aria-hidden="true" />
              </Button>
            ),
            items: data.todoLists.map((list) => ({
              id: `list:${list.id}`,
              label: list.name,
              icon:
                list.id === INBOX_ID ? (
                  <InboxIcon aria-hidden="true" />
                ) : (
                  <ListTodoIcon aria-hidden="true" />
                ),
              badge: counts[`list:${list.id}`] ?? 0,
            })),
          },
        ]}
      />
      <WorkbenchScreen
        title={title}
        actions={
          <>
            <div
              role="group"
              aria-label="切换视图模式"
              className="inline-flex items-center rounded-lg bg-muted/80 p-0.5"
            >
              {(
                [
                  {
                    value: TODO_VIEW_MODE.LIST,
                    label: "列表",
                    icon: ListTodoIcon,
                  },
                  {
                    value: TODO_VIEW_MODE.GANTT,
                    label: "甘特图",
                    icon: ChartGanttIcon,
                  },
                ] as const
              ).map(({ value, label, icon: Icon }) => {
                const active = viewMode === value
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStoredViewMode(value)}
                    className={cn(
                      "relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="todo-view-mode-pill"
                        transition={PILL_SPRING}
                        className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-xs ring-1 ring-border/60"
                      />
                    )}
                    <Icon
                      className="relative z-10 size-3.5"
                      aria-hidden="true"
                    />
                    <span className="relative z-10">{label}</span>
                  </button>
                )
              })}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="更多待办操作"
                    title="更多操作"
                    disabled={status !== "ready"}
                  />
                }
              >
                <MoreHorizontalIcon aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {!listId && currentView && (
                  <>
                    <DropdownMenuItem
                      onClick={() => setEditingView(currentView)}
                    >
                      <PencilIcon aria-hidden="true" />
                      编辑视图
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={data.todoViews.length <= 1}
                      onClick={() => setDeleting("view")}
                    >
                      <Trash2Icon aria-hidden="true" />
                      {data.todoViews.length <= 1
                        ? "至少保留一个视图"
                        : "删除视图"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                {currentList && currentList.id !== INBOX_ID && (
                  <>
                    <DropdownMenuItem
                      onClick={() => setEditingList(currentList)}
                    >
                      <PencilIcon aria-hidden="true" />
                      重命名清单
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setDeleting("list")}
                    >
                      <Trash2Icon aria-hidden="true" />
                      删除清单
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem onClick={() => setPrioritiesOpen(true)}>
                  <Settings2Icon aria-hidden="true" />
                  管理优先级
                </DropdownMenuItem>
                <TodoImport />
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              type="button"
              size="sm"
              onClick={() => setEditing("new")}
              disabled={status !== "ready"}
            >
              <PlusIcon aria-hidden="true" />
              新增待办
            </Button>
          </>
        }
      >
        <TodoState>
          <AnimatePresence mode="wait" initial={false}>
            {viewMode === TODO_VIEW_MODE.GANTT ? (
              <motion.div
                key="gantt"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={VIEW_SWAP}
                className="flex min-h-0 min-w-0 flex-1 flex-col"
              >
                <Card className="flex min-h-0 min-w-0 flex-1 flex-col gap-0 overflow-hidden py-0">
                  {!records.length && page.status !== "loading" ? (
                    <div className="flex min-h-[28rem] flex-1 items-center justify-center p-6">
                      <EmptyState
                        title={
                          page.status === "error"
                            ? "待办读取失败"
                            : search || query.rules.length
                              ? "没有匹配的待办"
                              : "暂无待办"
                        }
                        action={
                          page.status === "error"
                            ? "重试"
                            : search || query.rules.length
                              ? "清除筛选"
                              : "新增待办"
                        }
                        onAction={
                          page.status === "error"
                            ? page.retry
                            : search || query.rules.length
                              ? clearFilters
                              : () => setEditing("new")
                        }
                      />
                    </div>
                  ) : (
                    <TodoGantt
                      title={title}
                      records={records}
                      lists={data.todoLists}
                      priorities={data.todoPriorities}
                      today={today}
                      groupByList={!listId}
                      loading={page.status === "loading"}
                      toolbar={
                        <>
                          <Input
                            aria-label="搜索待办"
                            placeholder="搜索待办…"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            className="w-40"
                          />
                          <RuleFilters
                            fields={fields}
                            query={query}
                            onQueryChange={setQuery}
                            labels={TODO_FILTER_LABELS}
                          />
                        </>
                      }
                      onSelectTodo={(todo) => setEditing(todo)}
                      onToggleDone={(todo, done) =>
                        void updateTodo(todo, { done })
                      }
                      onReschedule={(todo, dates) =>
                        void updateTodo(todo, dates)
                      }
                      onCreateTask={(dates) => {
                        setNewTaskDates(dates ?? null)
                        setEditing("new")
                      }}
                    />
                  )}
                </Card>
              </motion.div>
            ) : (
              <motion.div
                key="list"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={VIEW_SWAP}
                className="flex min-h-0 min-w-0 flex-1 flex-col"
              >
                <RecordsGrid
                  fillHeight
                  title={title}
                  icon={<ListTodoIcon className="size-4" aria-hidden="true" />}
                  records={records}
                  loading={page.status === "loading"}
                  server={{
                    total: page.total,
                    pagination,
                    onPaginationChange: setPagination,
                    sorting: [],
                    onSortingChange: () => {},
                  }}
                  columns={columns}
                  leadingContent={
                    <form
                      className="flex flex-wrap items-center gap-2"
                      onSubmit={quickAdd}
                      onFocus={() => setQuickFocused(true)}
                      onBlur={(event) => {
                        if (
                          !event.currentTarget.contains(
                            event.relatedTarget as Node | null
                          )
                        ) {
                          setQuickFocused(false)
                        }
                      }}
                    >
                      <Input
                        aria-label="快速添加待办"
                        disabled={busyIds.includes("task:create")}
                        placeholder="输入待办标题，按 Enter 快速创建…"
                        value={quickTitle}
                        maxLength={200}
                        className="min-w-48 flex-1"
                        onChange={(event) => setQuickTitle(event.target.value)}
                      />
                      <AnimatePresence initial={false}>
                        {(quickFocused ||
                          quickTitle.trim() ||
                          quickPriority ||
                          quickDue) && (
                          <motion.div
                            key="quick-options"
                            initial={{ opacity: 0, x: -6 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: -6 }}
                            transition={VIEW_SWAP}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <div className="w-28">
                              <PrioritySelect
                                value={
                                  quickPriority ||
                                  String(defaults.priority ?? 4)
                                }
                                onChange={setQuickPriority}
                                priorities={data.todoPriorities}
                                disabled={busyIds.includes("task:create")}
                              />
                            </div>
                            <TodoDatePicker
                              id="quick-due-list"
                              value={quickDue}
                              label="截止日期"
                              compact
                              disabled={busyIds.includes("task:create")}
                              onChange={setQuickDue}
                            />
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          !quickTitle.trim() || busyIds.includes("task:create")
                        }
                      >
                        <PlusIcon aria-hidden="true" />
                        添加
                      </Button>
                    </form>
                  }
                  toolbar={
                    <>
                      <Input
                        aria-label="搜索待办"
                        placeholder="搜索待办、标签或步骤…"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        className="w-full sm:w-56"
                      />
                      <div className="w-36">
                        <Choice
                          value={sort ?? currentView?.sort ?? "due"}
                          onChange={setSort}
                          options={[
                            { value: "due", label: "按截止日期" },
                            { value: "priority", label: "按优先级" },
                            { value: "newest", label: "按创建时间" },
                          ]}
                          label="待办排序"
                        />
                      </div>
                      <RuleFilters
                        fields={fields}
                        query={query}
                        onQueryChange={setQuery}
                        labels={TODO_FILTER_LABELS}
                      />
                    </>
                  }
                  empty={
                    <EmptyState
                      title={
                        page.status === "error"
                          ? "待办读取失败"
                          : search || query.rules.length
                            ? "没有匹配的待办"
                            : "暂无待办"
                      }
                      action={
                        page.status === "error"
                          ? "重试"
                          : search || query.rules.length
                            ? "清除筛选"
                            : "新增待办"
                      }
                      onAction={
                        page.status === "error"
                          ? page.retry
                          : search || query.rules.length
                            ? clearFilters
                            : () => setEditing("new")
                      }
                    />
                  }
                />
              </motion.div>
            )}
          </AnimatePresence>
        </TodoState>
      </WorkbenchScreen>
      <TodoEditor
        open={!!target}
        todo={target}
        revision={editorRevision}
        listId={currentList?.id ?? INBOX_ID}
        defaults={
          target === "new" && newTaskDates
            ? { ...defaults, ...newTaskDates }
            : defaults
        }
        onClose={closeEditor}
        onReload={() => {
          if (target && target !== "new") {
            setEditing(data.todos.find((todo) => todo.id === target.id) ?? null)
            setEditorRevision((value) => value + 1)
          }
        }}
      />
      {editingList && (
        <ListDialog
          source={editingList === "new" ? undefined : editingList}
          onClose={() => setEditingList(null)}
        />
      )}
      {editingView && (
        <ViewDialog
          source={editingView === "new" ? undefined : editingView}
          onClose={() => setEditingView(null)}
          onSaved={(view) => {
            setParams({ view: view.id })
            clearFilters()
            setSort(null)
          }}
        />
      )}
      {prioritiesOpen && (
        <PriorityDialog onClose={() => setPrioritiesOpen(false)} />
      )}
      <DeleteConfirm
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={
          deleting === "view"
            ? "删除这个视图？"
            : deleting === "list"
              ? "删除这个清单？"
              : "删除这条待办？"
        }
        description={
          deleting === "view"
            ? `“${currentView?.name ?? ""}”`
            : deleting === "list"
              ? `${counts[`listTotal:${listId}`] ?? 0} 项待办将移入收集箱。`
              : `“${deleting?.title ?? ""}”`
        }
        onConfirm={async () => {
          const saved =
            deleting === "view" && currentView
              ? await deleteTodoView(currentView)
              : deleting === "list"
                ? await deleteTodoList(listId ?? "")
                : deleting && deleting !== "view"
                  ? await deleteTodo(deleting)
                  : false
          if (saved && deleting === "list") setParams({ list: INBOX_ID })
          if (saved && deleting === "view") {
            const remaining = data.todoViews.find(
              (v) => v.id !== currentView?.id
            )
            if (remaining) setParams({ view: remaining.id })
            clearFilters()
            setSort(null)
          }
          return saved
        }}
      />
    </>
  )
}
