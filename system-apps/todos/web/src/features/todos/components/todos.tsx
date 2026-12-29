import {
  RECORD_SELECTION_WIDTH,
  SelectionCount,
  useRecordSelection,
} from "@workbench/ui/use-record-selection"
import { useViewMotion } from "@workbench/ui/use-view-motion"
import { ViewModeSwitch } from "@workbench/ui/view-mode-switch"
import { ViewModeTransition } from "@workbench/ui/view-mode-transition"
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
  type FormEvent,
} from "react"
import { activateResource } from "@/lib/requests/invalidation"
import { Link, useSearchParams } from "react-router"
import {
  ArrowDownWideNarrowIcon,
  CalendarDaysIcon,
  CircleIcon,
  CircleCheckIcon,
  FlagIcon,
  SearchIcon,
  XIcon,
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
import type { PaginationState } from "@tanstack/react-table"
import { cn } from "@/lib/utils"
import { useTaskPage } from "../hooks/use-task-page"
import { todoApi } from "../api/api"
import type { ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"
import type { DataGridFeatures } from "@/components/reui/data-grid/data-grid"
import { Badge } from "@/components/reui/badge"
import { RuleFilters } from "@workbench/rules-react"
import { createFilterQuery } from "@workbench/rules-react/query"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from "@/components/ui/input-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  EmptyState,
  WorkbenchNavigation,
  WorkbenchScreen,
} from "@/features/workbench/components/components"
import { DeleteConfirm } from "@/features/workbench/components/dialogs"
import { type Todo } from "../model/model"
import {
  RecordHint,
  RecordsGrid,
} from "@/features/workbench/components/records-grid"

import { INBOX_ID, newTask } from "../model/task-rules"
import { useToday } from "../hooks/use-today"
import {
  createTodo,
  updateTodo,
  deleteTodos,
  deleteTodoList,
  deleteTodoView,
  useTodos,
  loadTodos,
  rememberTodos,
} from "../model/store"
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
import {
  TODO_SORT,
  TODO_SORT_LABELS,
  type TodoSort,
  type TodoView,
} from "../model/configuration"

const TODO_VIEW_MODE = {
  LIST: "list",
  GANTT: "gantt",
} as const
type TodoViewMode = (typeof TODO_VIEW_MODE)[keyof typeof TODO_VIEW_MODE]

const VIEW_MODE_STORAGE_KEY = "workbench.todos.viewMode"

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

/** 按智能视图或清单展示待办，支持在列表末行快速录入。 */
export function Todos() {
  const { data, busyIds, status, userId, counts } = useTodos()
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 15,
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
  const [sort, setSort] = useState<TodoSort | null>(null)
  const [query, setQuery] = useState(() => createFilterQuery())
  const [editing, setEditing] = useState<Todo | "new" | null>(null)
  const [newTaskDates, setNewTaskDates] = useState<{
    plannedFor: string
    dueDate: string
  } | null>(null)
  const [editingList, setEditingList] = useState<
    { id: string; name: string } | "new" | null
  >(null)
  const [deleting, setDeleting] = useState<Todo[] | "list" | "view" | null>(
    null
  )
  const [quickTitle, setQuickTitle] = useState("")
  const [quickPriority, setQuickPriority] = useState<string>("")
  const [quickDue, setQuickDue] = useState("")
  const [quickOpen, setQuickOpen] = useState(false)
  const quickTrigger = useRef<HTMLButtonElement>(null)
  const creating = busyIds.includes("task:create")
  const [compact, setCompact] = useState(false)
  /** 按工具栏可用宽度切换列布局，收起侧栏后重新利用空出的空间。 */
  const measureWorkspace = useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    const observer = new ResizeObserver(([entry]) =>
      setCompact(entry.contentRect.width < 780 + RECORD_SELECTION_WIDTH)
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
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
  // 仅将编译通过的规则传给分页请求，错误时保留工具栏供原地修改。
  const temporaryRule = useMemo(() => {
    try {
      const filterQuery = queryToRule(query, false)
      compileTodoRule(filterQuery, today)
      return { filterQuery, error: null }
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : "筛选条件不正确",
      }
    }
  }, [query, today])
  const viewError = !listId ? selectedView?.error : undefined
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
  const activeSort = sort ?? currentView?.sort ?? TODO_SORT.DUE
  const page = useTaskPage(
    {
      pageNum: viewMode === TODO_VIEW_MODE.GANTT ? 1 : pagination.pageIndex + 1,
      pageSize: viewMode === TODO_VIEW_MODE.GANTT ? 100 : pagination.pageSize,
      viewId: currentView?.id ?? "",
      listId: listId ?? "",
      search,
      sort: activeSort,
      ...(query.rules.length ? { filterQuery: temporaryRule.filterQuery } : {}),
    },
    status === "ready" && !viewError && !temporaryRule.error
  )
  // 列表与甘特图已有进退场动画，这里只处理清单和智能视图导航。
  const taskSurface = useViewMotion(
    listId ? `list:${listId}` : `view:${currentView?.id ?? ""}`,
    page.status === "loading"
  )
  const records = page.records
  const selection = useRecordSelection(
    viewMode === TODO_VIEW_MODE.LIST && !viewError && !temporaryRule.error
      ? records
      : [],
    Checkbox,
    (todo) => todo.title
  )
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
  /** 收起后将键盘焦点交回列表末尾的入口，未提交的草稿留在当前页。 */
  function closeQuickAdd() {
    setQuickOpen(false)
    requestAnimationFrame(() => quickTrigger.current?.focus())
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
      closeQuickAdd()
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
  /** 标题行容纳标签和进度，窄屏把状态、日期和清单放在第二行。 */
  function taskTitle(todo: Todo) {
    const completed = todo.steps.filter((step) => step.done).length
    return (
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-pressed={todo.done}
          aria-label={`${todo.done ? "取消完成" : "完成"}：${todo.title}`}
          title={todo.done ? "取消完成" : "完成待办"}
          disabled={busyIds.includes(todo.id)}
          onClick={() => void updateTodo(todo, { done: !todo.done })}
        >
          {todo.done ? (
            <CircleCheckIcon aria-hidden="true" />
          ) : (
            <CircleIcon aria-hidden="true" />
          )}
        </Button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              to={`?${new URLSearchParams({ ...Object.fromEntries(params), task: todo.id })}`}
              title={todo.title}
              className={cn(
                "min-w-0 truncate text-sm underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring",
                todo.done && "text-muted-foreground line-through"
              )}
            >
              {todo.title}
            </Link>
            {!compact &&
              todo.tags.slice(0, 2).map((tag) => (
                <Badge key={tag} variant="secondary" className="max-w-1/5">
                  <span className="truncate">{tag}</span>
                </Badge>
              ))}
            {!compact && todo.tags.length > 2 && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                +{todo.tags.length - 2}
              </span>
            )}
            {todo.steps.length > 0 && (
              <span
                aria-label={`步骤进度 ${completed}/${todo.steps.length}`}
                className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums"
              >
                <ListChecksIcon className="size-3.5" aria-hidden="true" />
                {completed}/{todo.steps.length}
              </span>
            )}
            {todo.note.trim() && (
              <RecordHint label={`查看待办备注：${todo.title}`}>
                {todo.note}
              </RecordHint>
            )}
          </div>
          {compact && (
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              {taskStatus(todo, completed)}
              {(todo.dueDate || todo.plannedFor) && schedule(todo)}
              {!listId && (
                <span className="min-w-0 flex-1 truncate">
                  {data.todoLists.find((list) => list.id === todo.listId)?.name}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  /** 完成状态优先于逾期和计划进度。 */
  function taskStatus(todo: Todo, stepsDone: number) {
    const meta = todo.done
      ? { label: "已完成", variant: "success-light" as const }
      : todo.dueDate && todo.dueDate < today
        ? { label: "已逾期", variant: "destructive-light" as const }
        : stepsDone > 0 || (todo.plannedFor && todo.plannedFor <= today)
          ? { label: "进行中", variant: "info-light" as const }
          : { label: "待办", variant: "outline" as const }
    return <Badge variant={meta.variant}>{meta.label}</Badge>
  }

  /** 排期按工作区日期缩写，完整日期保留在提示中。 */
  function schedule(todo: Todo) {
    const startText = todo.plannedFor ?? todo.dueDate
    const endText = todo.dueDate ?? todo.plannedFor
    if (!startText || !endText) {
      return <span className="text-sm text-muted-foreground">—</span>
    }
    /** 当年日期省略年份，跨年保留完整日期。 */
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

    return (
      <span
        className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
        title={startText === endText ? endText : `${startText} → ${endText}`}
      >
        <CalendarDaysIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{rangeLabel}</span>
      </span>
    )
  }

  const columns: ColumnDef<DataGridFeatures, Todo>[] = [
    selection.column,
    {
      accessorKey: "title",
      header: "待办内容",
      size: compact ? 154 : 240,
      meta: { fillWidth: true },
      cell: ({ row }) => taskTitle(row.original),
    },
    {
      id: "status",
      header: "状态",
      size: 90,
      cell: ({ row }) =>
        taskStatus(
          row.original,
          row.original.steps.filter((step) => step.done).length
        ),
    },
    {
      accessorKey: "priority",
      header: "优先级",
      size: compact ? 58 : 116,
      cell: ({ row }) => {
        const priority = data.todoPriorities.find(
          (p) => p.value === row.original.priority
        )
        return (
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busyIds.includes(row.original.id)}
              render={
                <Button
                  type="button"
                  size={compact ? "icon-sm" : "sm"}
                  variant="ghost"
                  title={priority?.name}
                  aria-label={`调整优先级：${row.original.title}，${priority?.name ?? "—"}`}
                  className={cn(
                    "max-w-full text-muted-foreground",
                    compact ? "ms-1" : "-ms-2"
                  )}
                />
              }
            >
              <FlagIcon aria-hidden="true" style={{ color: priority?.color }} />
              {!compact && (
                <span className="truncate font-normal">
                  {priority?.name ?? "—"}
                </span>
              )}
            </DropdownMenuTrigger>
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
        )
      },
    },
    {
      accessorKey: "dueDate",
      header: "排期",
      size: 158,
      cell: ({ row }) => schedule(row.original),
    },
    {
      accessorKey: "listId",
      header: "所属清单",
      size: 112,
      enableResizing: false,
      cell: ({ row }) => (
        <span className="block truncate text-xs text-muted-foreground">
          {data.todoLists.find((list) => list.id === row.original.listId)?.name}
        </span>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">操作</span>,
      size: 56,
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
                onClick={() => setDeleting([row.original])}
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
  const filtered = search || query.rules.length
  const empty = (
    <EmptyState
      title={
        page.status === "error"
          ? "待办读取失败"
          : filtered
            ? "没有匹配的待办"
            : "暂无待办"
      }
      action={
        page.status === "error" ? "重试" : filtered ? "清除筛选" : "新增待办"
      }
      onAction={
        page.status === "error"
          ? page.retry
          : filtered
            ? clearFilters
            : () => setEditing("new")
      }
    />
  )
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
              <span className="sr-only sm:not-sr-only">新增待办</span>
            </Button>
          </>
        }
      >
        <div
          ref={measureWorkspace}
          className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 pb-1 sm:px-4"
        >
          <InputGroup className="mr-auto max-sm:basis-full sm:max-w-72">
            <InputGroupInput
              aria-label="搜索待办"
              placeholder={compact ? "搜索待办" : "搜索待办、标签或步骤"}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            {search && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  aria-label="清空搜索"
                  onClick={() => setSearch("")}
                >
                  <XIcon aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
          {selection.selected.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label="批量待办操作"
                  />
                }
              >
                <MoreHorizontalIcon aria-hidden="true" />
                <SelectionCount count={selection.selected.length} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={selection.clear}>
                  取消选择
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  disabled={selection.ids.some((id) => busyIds.includes(id))}
                  onClick={() => setDeleting(selection.selected)}
                >
                  <Trash2Icon aria-hidden="true" />
                  删除所选待办
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <RuleFilters
            fields={fields}
            query={query}
            onQueryChange={setQuery}
            labels={TODO_FILTER_LABELS}
          />
          {viewMode === TODO_VIEW_MODE.LIST && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`待办排序，${TODO_SORT_LABELS[activeSort]}`}
                  />
                }
              >
                <ArrowDownWideNarrowIcon aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">
                  {TODO_SORT_LABELS[activeSort]}
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup
                  value={activeSort}
                  onValueChange={(value) => setSort(value as TodoSort)}
                >
                  {Object.entries(TODO_SORT_LABELS).map(([value, label]) => (
                    <DropdownMenuRadioItem
                      key={value}
                      value={value}
                      closeOnClick
                    >
                      {label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <ViewModeSwitch<TodoViewMode>
            className="max-sm:ml-auto"
            aria-label="切换视图模式"
            value={viewMode}
            onValueChange={setStoredViewMode}
            options={[
              {
                value: TODO_VIEW_MODE.LIST,
                label: "列表",
                icon: <ListTodoIcon aria-hidden="true" />,
              },
              {
                value: TODO_VIEW_MODE.GANTT,
                label: "甘特图",
                icon: <ChartGanttIcon aria-hidden="true" />,
              },
            ]}
          />
        </div>
        {viewError && currentView ? (
          <EmptyState
            title={viewError}
            action="编辑视图"
            onAction={() => setEditingView(currentView)}
          />
        ) : temporaryRule.error ? (
          <EmptyState
            title={temporaryRule.error}
            action="清除筛选"
            onAction={clearFilters}
          />
        ) : (
          <ViewModeTransition
            value={viewMode}
            ref={taskSurface}
            className={viewMode === TODO_VIEW_MODE.GANTT ? "mt-2" : undefined}
          >
            {viewMode === TODO_VIEW_MODE.GANTT ? (
              !records.length && page.status !== "loading" ? (
                empty
              ) : (
                <TodoGantt
                  title={title}
                  records={records}
                  lists={data.todoLists}
                  priorities={data.todoPriorities}
                  today={today}
                  groupByList={!listId}
                  loading={page.status === "loading"}
                  onSelectTodo={(todo) => setEditing(todo)}
                  onToggleDone={(todo, done) => void updateTodo(todo, { done })}
                  onReschedule={(todo, dates) => void updateTodo(todo, dates)}
                  onCreateTask={(dates) => {
                    setNewTaskDates(dates ?? null)
                    setEditing("new")
                  }}
                />
              )
            ) : (
              <RecordsGrid
                records={records}
                loading={page.status === "loading"}
                failed={page.status === "error"}
                server={{
                  total: page.total,
                  pagination,
                  onPaginationChange: setPagination,
                }}
                columns={columns.filter((column) => {
                  if (column.id === "status") return !compact
                  if ("accessorKey" in column) {
                    if (column.accessorKey === "listId")
                      return !compact && !listId
                    if (column.accessorKey === "dueDate") return !compact
                  }
                  return true
                })}
                trailingContent={
                  <div
                    data-slot="grid-trailing"
                    className="shrink-0 border-t border-border/60"
                  >
                    {quickOpen ? (
                      <form
                        className="flex flex-wrap items-center gap-2 px-4 py-1.5"
                        onSubmit={quickAdd}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Escape" &&
                            !event.nativeEvent.isComposing &&
                            event.currentTarget.contains(event.target as Node)
                          ) {
                            closeQuickAdd()
                          }
                        }}
                      >
                        <Input
                          autoFocus
                          aria-label="快速添加待办"
                          disabled={creating}
                          placeholder="输入标题，按 Enter 添加"
                          value={quickTitle}
                          maxLength={200}
                          className="min-w-44 flex-1 max-sm:basis-full"
                          onChange={(event) =>
                            setQuickTitle(event.target.value)
                          }
                        />
                        <div className="w-32">
                          <PrioritySelect
                            value={
                              quickPriority || String(defaults.priority ?? 4)
                            }
                            onChange={setQuickPriority}
                            priorities={data.todoPriorities}
                            disabled={creating}
                          />
                        </div>
                        <TodoDatePicker
                          id="quick-due-list"
                          value={quickDue}
                          label="截止日期"
                          compact
                          disabled={creating}
                          onChange={setQuickDue}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={!quickTitle.trim() || creating}
                        >
                          添加
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label="收起快速添加"
                          onClick={closeQuickAdd}
                        >
                          <XIcon aria-hidden="true" />
                        </Button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        ref={quickTrigger}
                        className="flex w-full items-center gap-2 px-4 py-3 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
                        onClick={() => setQuickOpen(true)}
                      >
                        <PlusIcon aria-hidden="true" className="size-4" />
                        快速添加待办
                      </button>
                    )}
                  </div>
                }
                empty={empty}
              />
            )}
          </ViewModeTransition>
        )}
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
              : deleting && deleting.length > 1
                ? `删除所选的 ${deleting.length} 条待办？`
                : "删除这条待办？"
        }
        description={
          deleting === "view"
            ? `“${currentView?.name ?? ""}”`
            : deleting === "list"
              ? `${counts[`listTotal:${listId}`] ?? 0} 项待办将移入收集箱。`
              : deleting && deleting.length > 1
                ? "这些待办及其步骤将被删除，无法恢复。"
                : `“${deleting?.[0].title ?? ""}”`
        }
        onConfirm={async () => {
          const saved =
            deleting === "view" && currentView
              ? await deleteTodoView(currentView)
              : deleting === "list"
                ? await deleteTodoList(listId ?? "")
                : deleting && deleting !== "view"
                  ? await deleteTodos(deleting)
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
