import { useMarket } from "@/features/subapps/model/market"
import { ACTIVITY_CAPABILITY } from "@/features/subapps/model/types"
import { useState } from "react"
import type { PaginationState, SortingState } from "@tanstack/react-table"
import {
  dashboardStatisticsSchema,
  dashboardPageSchema,
  dashboardIssuesSchema,
  emptyStatistics,
  emptyDashboardPage,
  emptyIssues,
  useWorkbenchQuery,
} from "@/features/workbench/model/remote"
import { Link, useNavigate } from "react-router"
import {
  BotIcon,
  FilesIcon,
  LayoutDashboardIcon,
  ListTodoIcon,
  MailIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"
import { Badge } from "@/components/reui/badge"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  EmptyState,
  WorkbenchScreen,
} from "@/features/workbench/components/components"
import { formatSize } from "@/features/workbench/model/model"
import {
  RecordsGrid,
  type RecordColumn,
} from "@/features/workbench/components/records-grid"
import {
  useTaskIntegration,
  useTaskCapabilities,
} from "@/features/workbench/model/tasks"
import { activityDay, recentDailySeries } from "../model/activity"
import {
  CompletionDonut,
  SegmentBar,
  SparklineArea,
  StatCard,
} from "./stat-cards"
import { WorkbenchActivity } from "./workbench-activity"
import { ConnectionsHealthCard, FocusTodosCard } from "./focus-rail"

type RecentRecord = {
  id: string
  title: string
  kind: "todo" | "mail" | "asset"
  source: string
  status: string
  timestamp: string
  href: string
  todoId?: string
  version: number
}

const RECORD_KINDS = [
  { value: "all", label: "全部" },
  { value: "todo", label: "待办" },
  { value: "mail", label: "邮件" },
  { value: "asset", label: "文件" },
] as const

const KIND_LABELS: Record<RecentRecord["kind"], string> = {
  todo: "待办",
  mail: "邮件",
  asset: "文件",
}

const MODULE_ICON_TONE: Record<RecentRecord["kind"], string> = {
  todo: "text-blue-600 dark:text-blue-400",
  mail: "text-violet-600 dark:text-violet-400",
  asset: "text-teal-600 dark:text-teal-400",
}

const ASSET_SEGMENT_TONE = {
  image: "bg-sky-500 dark:bg-sky-400",
  document: "bg-amber-500 dark:bg-amber-400",
  other: "bg-muted-foreground/35",
} as const

const dateBannerFormatter = new Intl.DateTimeFormat("zh-CN", {
  month: "long",
  day: "numeric",
  weekday: "long",
})

/** 按当前时段返回简短问候语。 */
function greetingFor(date: Date) {
  const hour = date.getHours()
  if (hour < 6) return "夜深了"
  if (hour < 12) return "早上好"
  if (hour < 18) return "下午好"
  return "晚上好"
}

/** Use file-type icons without fetching protected content across applications. */
function RecordKindLead({ record }: { record: RecentRecord }) {
  if (record.kind === "asset")
    return <FileTypeIcon file={{ name: record.title, type: "" }} size="mini" />
  const className = cn("size-4 shrink-0", MODULE_ICON_TONE[record.kind])
  if (record.kind === "todo") {
    return (
      <span className="inline-flex size-5 shrink-0 items-center justify-center">
        <ListTodoIcon aria-hidden="true" className={className} />
      </span>
    )
  }
  return (
    <span className="inline-flex size-5 shrink-0 items-center justify-center">
      <MailIcon aria-hidden="true" className={className} />
    </span>
  )
}

/** 个人工作台驾驶舱：顶部快捷指挥栏、非对称 8:4 看板与底部最近记录。 */
export function Dashboard() {
  const { available } = useTaskCapabilities()
  const { hasActivity, signature, loading, error, reload } = useMarket()
  const navigate = useNavigate()
  if (loading)
    return (
      <Skeleton
        role="status"
        aria-label="正在读取应用"
        className="h-32 w-full"
      />
    )
  if (error)
    return (
      <EmptyState title={error} action="重试" onAction={() => void reload()} />
    )
  if (!hasActivity && !available)
    return (
      <EmptyState
        title="暂无看板数据"
        action="打开应用市场"
        onAction={() => navigate("/apps")}
      />
    )
  return <ActiveDashboard key={signature} />
}

/** Rebuild cached queries and filters when a dashboard source is removed. */
function ActiveDashboard() {
  const { activityLinks } = useMarket()
  const tasks = useTaskIntegration()
  const todos = tasks.available
  const mail = activityLinks.get(ACTIVITY_CAPABILITY.MAIL)
  const assets = activityLinks.get(ACTIVITY_CAPABILITY.ASSETS)
  const visibleKinds = RECORD_KINDS.filter(
    (item) =>
      item.value === "all" ||
      (item.value === "todo" && tasks.activity) ||
      (item.value === "mail" && mail) ||
      (item.value === "asset" && assets)
  )
  const quickLaunch = [
    { label: "AI 助手", href: "/agent", icon: BotIcon },
    ...(mail ? [{ label: "收件箱", href: mail, icon: MailIcon }] : []),
    ...(assets ? [{ label: "文件资产", href: assets, icon: FilesIcon }] : []),
  ]
  const navigate = useNavigate()
  const [kind, setKind] = useState("all")
  const [search, setSearch] = useState("")
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  })
  const [sorting, setSorting] = useState<SortingState>([])

  const summary = useWorkbenchQuery(
    "/statistics",
    dashboardStatisticsSchema,
    emptyStatistics
  )
  const issueQuery = useWorkbenchQuery(
    "/issues",
    dashboardIssuesSchema,
    emptyIssues
  )
  const sort = sorting[0]
    ? `${sorting[0].id}:${sorting[0].desc ? "desc" : "asc"}`
    : "timestamp:desc"
  const queryKey = JSON.stringify([kind, search, sort])
  const [previousQuery, setPreviousQuery] = useState(queryKey)
  if (previousQuery !== queryKey) {
    setPreviousQuery(queryKey)
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }
  const params = new URLSearchParams({
    pageNum: String(pagination.pageIndex + 1),
    pageSize: String(pagination.pageSize),
    kind,
    search,
    sort,
  })
  const recentQuery = useWorkbenchQuery(
    `/records/page?${params}`,
    dashboardPageSchema,
    emptyDashboardPage
  )

  const stats = summary.data
  const pending = stats.todos.tasks
  const taskStatus =
    summary.status === "ready" && !stats.todos.available
      ? "error"
      : summary.status
  const issues = issueQuery.data.connections
  const healthy = stats.healthy
  const unread = stats.mail.unread
  const mailTotal = stats.mail.total
  const recent = recentQuery.data.records

  const today = new Date()
  const todayDay = activityDay(today)
  const mailSparkline = recentDailySeries(stats.mail.daily, today, 7)

  const todoDone = Math.max(0, stats.todos.total - stats.todos.pending)
  const assetOther = Math.max(
    0,
    stats.assets.total - stats.assets.images - stats.assets.documents
  )

  const isRefreshing =
    summary.status === "loading" ||
    issueQuery.status === "loading" ||
    recentQuery.status === "loading"

  const reloadAll = () => {
    summary.reload()
    issueQuery.reload()
    recentQuery.reload()
  }

  const columns: RecordColumn<RecentRecord>[] = [
    {
      accessorKey: "title",
      header: "内容",
      enableSorting: true,
      size: 340,
      meta: { fillWidth: true },
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <RecordKindLead record={row.original} />
          <Link
            to={row.original.href}
            className="block min-w-0 truncate text-sm font-normal underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            title={row.original.title}
          >
            {row.original.title}
          </Link>
        </div>
      ),
    },
    {
      accessorKey: "kind",
      header: "类型",
      size: 100,
      cell: ({ row }) => (
        <Badge variant="outline">{KIND_LABELS[row.original.kind]}</Badge>
      ),
    },
    {
      accessorKey: "source",
      header: "来源",
      size: 160,
      cell: ({ row }) => (
        <span
          className="block truncate text-sm text-muted-foreground"
          title={row.original.source}
        >
          {row.original.source}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "状态",
      size: 130,
      cell: ({ row }) =>
        row.original.todoId ? (
          <span className="flex items-center gap-2">
            <Checkbox
              aria-label={`${row.original.status === "已完成" ? "取消完成" : "完成"}：${row.original.title}`}
              checked={row.original.status === "已完成"}
              disabled={
                !tasks.canComplete || tasks.busy.includes(row.original.todoId!)
              }
              onCheckedChange={(done) => {
                void tasks.complete(
                  { id: row.original.todoId!, version: row.original.version },
                  done
                )
              }}
            />
            <Badge
              variant={
                row.original.status === "已完成"
                  ? "success-light"
                  : "warning-light"
              }
            >
              {row.original.status}
            </Badge>
          </span>
        ) : (
          <Badge
            variant={row.original.status === "未读" ? "info-light" : "outline"}
          >
            {row.original.status}
          </Badge>
        ),
    },
    {
      accessorKey: "timestamp",
      header: "记录时间",
      enableSorting: true,
      dataType: "datetime",
    },
  ]

  return (
    <WorkbenchScreen
      title="Dashboard"
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isRefreshing}
          onClick={reloadAll}
        >
          {isRefreshing ? (
            <Spinner aria-hidden="true" />
          ) : (
            <RefreshCwIcon aria-hidden="true" />
          )}
          刷新
        </Button>
      }
    >
      <div className="flex min-w-0 flex-col gap-6 pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {greetingFor(today)}
            </h2>
            <span
              aria-hidden="true"
              className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
            />
            <span className="text-sm text-muted-foreground">
              {dateBannerFormatter.format(today)}
            </span>
            {summary.status === "ready" && issues.length > 0 && (
              <Badge variant="destructive-light">
                {issues.length} 个连接异常
              </Badge>
            )}
            {summary.status === "ready" &&
              issues.length === 0 &&
              stats.todos.pending === 0 && (
                <Badge variant="success-light">状态良好</Badge>
              )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {quickLaunch.map((item) => {
              const Icon = item.icon
              return (
                <Button
                  key={item.href}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => navigate(item.href)}
                >
                  <Icon aria-hidden="true" />
                  {item.label}
                </Button>
              )
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-4 xl:col-span-8">
            <div
              className={cn(
                "grid grid-cols-1 gap-4",
                todos && mail && assets
                  ? "sm:grid-cols-3"
                  : Number(todos) + Number(mail) + Number(assets) === 2 &&
                      "sm:grid-cols-2"
              )}
            >
              {todos && (
                <StatCard
                  icon={
                    <ListTodoIcon
                      aria-hidden="true"
                      className={MODULE_ICON_TONE.todo}
                    />
                  }
                  title="待完成事项"
                  badge={
                    taskStatus === "loading" ? (
                      <Skeleton className="h-5 w-14" />
                    ) : taskStatus === "error" ? null : (
                      <Badge
                        variant={
                          stats.todos.pending === 0
                            ? "success-light"
                            : "outline"
                        }
                      >
                        {stats.todos.pending === 0 ? "已清空" : "进行中"}
                      </Badge>
                    )
                  }
                  value={
                    taskStatus === "loading" ? (
                      <Skeleton className="h-8 w-14" />
                    ) : taskStatus === "error" ? (
                      "—"
                    ) : (
                      String(stats.todos.pending)
                    )
                  }
                  basis={
                    taskStatus === "error"
                      ? "待办摘要不可用"
                      : `${stats.todos.listCount} 个清单 · 共 ${stats.todos.total} 项`
                  }
                  action={{
                    label: taskStatus === "error" ? "重试" : "处理待办",
                    onClick: () =>
                      taskStatus === "error"
                        ? summary.reload()
                        : navigate(tasks.href()),
                  }}
                >
                  {taskStatus === "loading" ? (
                    <Skeleton className="mt-auto h-14 w-full" />
                  ) : taskStatus === "error" ? null : (
                    <CompletionDonut
                      done={todoDone}
                      open={stats.todos.pending}
                      openColor="var(--color-blue-500)"
                      openLabel="待完成"
                      doneLabel="已完成"
                    />
                  )}
                </StatCard>
              )}

              {mail && (
                <StatCard
                  icon={
                    <MailIcon
                      aria-hidden="true"
                      className={MODULE_ICON_TONE.mail}
                    />
                  }
                  title="未读邮件"
                  badge={
                    summary.status === "loading" ? (
                      <Skeleton className="h-5 w-14" />
                    ) : summary.status === "error" ? null : (
                      <Badge
                        variant={unread === 0 ? "success-light" : "info-light"}
                      >
                        {unread === 0 ? "全部已读" : "需查阅"}
                      </Badge>
                    )
                  }
                  value={
                    summary.status === "loading" ? (
                      <Skeleton className="h-8 w-14" />
                    ) : summary.status === "error" ? (
                      "—"
                    ) : (
                      String(unread)
                    )
                  }
                  basis={`${stats.mail.accountCount} 个账号 · 共 ${mailTotal} 封`}
                  action={{
                    label: summary.status === "error" ? "重试" : "打开收件箱",
                    onClick: () =>
                      summary.status === "error"
                        ? summary.reload()
                        : navigate(mail),
                  }}
                >
                  {summary.status === "loading" ? (
                    <Skeleton className="mt-auto h-14 w-full" />
                  ) : (
                    <SparklineArea
                      points={mailSparkline}
                      color="var(--color-violet-500)"
                      seriesLabel="收到邮件"
                      summaryLabel={`近 7 天收到邮件走势，今日 ${mailSparkline[mailSparkline.length - 1]?.value ?? 0} 封`}
                    />
                  )}
                </StatCard>
              )}

              {assets && (
                <StatCard
                  icon={
                    <FilesIcon
                      aria-hidden="true"
                      className={MODULE_ICON_TONE.asset}
                    />
                  }
                  title="文件资产"
                  badge={
                    summary.status === "loading" ? (
                      <Skeleton className="h-5 w-14" />
                    ) : summary.status === "error" ? null : (
                      <Badge variant="outline">
                        {formatSize(stats.assets.size)}
                      </Badge>
                    )
                  }
                  value={
                    summary.status === "loading" ? (
                      <Skeleton className="h-8 w-14" />
                    ) : summary.status === "error" ? (
                      "—"
                    ) : (
                      String(stats.assets.total)
                    )
                  }
                  basis={`${stats.storageCount} 个存储源 · S3 / MinIO`}
                  action={{
                    label: summary.status === "error" ? "重试" : "查看资产",
                    onClick: () =>
                      summary.status === "error"
                        ? summary.reload()
                        : navigate(assets),
                  }}
                >
                  <SegmentBar
                    label="文件分类"
                    segments={[
                      {
                        key: "image",
                        label: "图片",
                        count: stats.assets.images,
                        tone: ASSET_SEGMENT_TONE.image,
                      },
                      {
                        key: "document",
                        label: "文档",
                        count: stats.assets.documents,
                        tone: ASSET_SEGMENT_TONE.document,
                      },
                      {
                        key: "other",
                        label: "其他",
                        count: assetOther,
                        tone: ASSET_SEGMENT_TONE.other,
                      },
                    ]}
                  />
                </StatCard>
              )}
            </div>

            <WorkbenchActivity
              counts={{
                todos: stats.todos.daily,
                mail: stats.mail.daily,
                assets: stats.assets.daily,
              }}
              status={summary.status}
              onRetry={summary.reload}
              className="flex-1"
            />
          </div>

          <div className="flex min-w-0 flex-col gap-4 xl:col-span-4">
            {todos && (
              <FocusTodosCard
                pending={pending}
                totalPending={stats.todos.pending}
                todayDay={todayDay}
                status={taskStatus}
                tasks={tasks}
                onRetry={summary.reload}
                onOpenTodos={() => navigate(tasks.href())}
              />
            )}
            {(mail || assets) && (
              <ConnectionsHealthCard
                healthy={healthy}
                total={stats.connectionTotal}
                issues={issues}
                status={
                  summary.status === "error" || issueQuery.status === "error"
                    ? "error"
                    : summary.status === "loading" ||
                        issueQuery.status === "loading"
                      ? "loading"
                      : "ready"
                }

                onRetryQuery={() => {
                  summary.reload()
                  issueQuery.reload()
                }}
              />
            )}
          </div>
        </div>

        <RecordsGrid
          title="最近记录"
          autoPageSize={false}
          icon={<LayoutDashboardIcon className="size-4" aria-hidden="true" />}
          records={recent}
          loading={recentQuery.status === "loading"}
          server={{
            total: recentQuery.data.total,
            pagination,
            onPaginationChange: setPagination,
            sorting,
            onSortingChange: setSorting,
          }}
          columns={columns}
          toolbar={
            <>
              <ToggleGroup
                multiple={false}
                value={[kind]}
                onValueChange={(value: string[]) => {
                  const next = RECORD_KINDS.find(
                    (item) => item.value === value[0]
                  )
                  if (next) setKind(next.value)
                }}
                variant="outline"
                size="sm"
                spacing={0}
                aria-label="按记录类型筛选"
              >
                {visibleKinds.map((item) => (
                  <ToggleGroupItem
                    key={item.value}
                    value={item.value}
                    className="text-muted-foreground data-pressed:text-foreground"
                  >
                    {item.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <div className="relative w-full sm:w-56">
                <Input
                  aria-label="搜索最近记录"
                  placeholder="搜索内容或来源…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className={search ? "pr-8" : undefined}
                />
                {search && (
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label="清空搜索"
                    onClick={() => setSearch("")}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground"
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                )}
              </div>
            </>
          }
          empty={
            <EmptyState
              title={
                recentQuery.status === "error"
                  ? "记录读取失败"
                  : "没有匹配的记录"
              }
              action={recentQuery.status === "error" ? "重试" : "查看全部"}
              onAction={() => {
                if (recentQuery.status === "error") {
                  recentQuery.reload()
                  return
                }
                setKind("all")
                setSearch("")
              }}
            />
          }
        />
      </div>
    </WorkbenchScreen>
  )
}
