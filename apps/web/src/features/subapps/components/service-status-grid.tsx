import { createContext, useContext, useMemo, useState } from "react"
import { useTable, type ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router"
import { cn } from "cn"
import {
  ChartSplineIcon,
  CircleHelpIcon,
  SearchIcon,
  ScrollTextIcon,
} from "lucide-react"

import {
  DataGrid,
  dataGridFeatures,
  type DataGridFeatures,
} from "@/components/reui/data-grid/data-grid"
import { DataGridTable } from "@/components/reui/data-grid/data-grid-table"
import { IconTile } from "@/components/reui/icon-tile"
import { Button } from "@/components/ui/button"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { OptionSelect } from "@/components/shared/option-select"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DataGridPagination } from "@/features/dashboard/components/data-grid-pagination"
import { EmptyState } from "@/features/workbench/components/components"
import { APP_STATUS_META, formatCount, formatPercent } from "../model/format"
import {
  SUB_APP_STATUS,
  VERSION_TAB,
  type SubAppStatus,
  type AppMonitor,
  type SubAppSummary,
} from "../model/types"
import { AppIcon } from "./app-icon"
import { AppStatusBadge } from "./status-badges"

// DataGrid 默认给悬停和选中行着色。两张应用表只在可操作控件上反馈状态。
export const APP_GRID_ROW_CLASS =
  "hover:bg-transparent data-[state=selected]:bg-transparent"

export type ServiceRow = {
  app: SubAppSummary
  buckets: AppMonitor["hours"][string]
  total: number
  failures: number
  availability: number | null
}

const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

/** Align every card and service row with the server's rolling 24-hour window. */
export function monitorTimes(generatedAt: string) {
  const end = Date.parse(generatedAt)
  return Array.from({ length: 25 }, (_, i) =>
    clock.format(end - (24 - i) * 3_600_000)
  )
}

export const HourContext = createContext<{
  hour: number | null
  setHour: (hour: number | null) => void
  ranges: string[]
} | null>(null)

const TIMELINE_LEGEND = [
  ["bg-success", "全部通过"],
  ["bg-warning", "部分失败"],
  ["bg-destructive", "全部失败"],
  ["bg-muted", "无记录"],
] as const

/** 滑过或用方向键查看同一时段的通过数，窄屏在健康条旁显示时段。 */
export function HealthCell({
  service,
}: {
  service: Pick<ServiceRow, "app" | "buckets" | "availability">
}) {
  const { hour, setHour, ranges } = useContext(HourContext)!
  const { app, buckets, availability } = service
  const selected = hour ?? 23
  const sample = buckets[selected]
  const result = sample.total
    ? sample.passed + "/" + sample.total + " 通过"
    : "无检查"
  return (
    <div className="relative flex items-center gap-3">
      {hour !== null && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-full left-0 hidden text-xs text-muted-foreground @max-2xl/grid:block"
        >
          {ranges[hour]}
        </span>
      )}
      <div className="relative grid flex-1 grid-cols-24 gap-0.5 py-1 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
        {buckets.map((bucket, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={cn(
              "h-2.5 rounded-[2px] transition-opacity duration-150 motion-reduce:transition-none",
              !bucket.total
                ? "bg-muted"
                : bucket.total === bucket.passed
                  ? "bg-success"
                  : !bucket.passed
                    ? "bg-destructive"
                    : "bg-warning",
              hour !== null && hour !== index && "opacity-30"
            )}
          />
        ))}
        <input
          type="range"
          min={0}
          max={23}
          value={selected}
          aria-label={app.name + " 每小时健康检查"}
          aria-valuetext={ranges[selected] + "，" + result}
          className="absolute inset-0 size-full cursor-crosshair opacity-0"
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            const position = (event.clientX - rect.left) / rect.width
            setHour(Math.max(0, Math.min(23, Math.floor(position * 24))))
          }}
          onPointerLeave={(event) => {
            if (
              event.pointerType === "mouse" &&
              !event.currentTarget.matches(":focus-visible")
            )
              setHour(null)
          }}
          onFocus={() => setHour(hour ?? 23)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setHour(null)
          }}
          onBlur={() => setHour(null)}
          onChange={(event) => setHour(Number(event.target.value))}
        />
      </div>
      <span className="w-14 shrink-0 text-right text-xs font-medium tabular-nums">
        {hour !== null ? (
          sample.total ? (
            sample.passed + "/" + sample.total
          ) : (
            <span className="font-normal text-muted-foreground">—</span>
          )
        ) : availability === null ? (
          <span className="font-normal text-muted-foreground">—</span>
        ) : (
          formatPercent(availability)
        )}
      </span>
    </div>
  )
}

/** 列头展示 24h 健康标题与图例提示，滑过色块时原地显示对应时段。 */
function HealthHeader() {
  const { hour, ranges } = useContext(HourContext)!
  return (
    <span className="inline-flex items-center gap-1.5">
      {hour === null && <span>24h 健康</span>}
      {hour !== null ? (
        <span className="font-normal text-foreground tabular-nums">
          {ranges[hour]}
        </span>
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label="健康检查图例"
                className="inline-flex cursor-pointer items-center text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              />
            }
          >
            <CircleHelpIcon className="size-3.5" aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent side="top">
            <div className="flex flex-col gap-1.5 py-0.5">
              <span>
                每格 1 小时（左 24 小时前 → 右现在），滑过查看时段详情
              </span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {TIMELINE_LEGEND.map(([color, label]) => (
                  <span key={label} className="inline-flex items-center gap-1">
                    <span className={cn("size-2 rounded-xs", color)} />
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  )
}

const TrendContext = createContext<{
  selectedId?: string
  onSelect: (id: string) => void
} | null>(null)

/** 在列表中切换单应用趋势，并保留日志的直接入口。 */
function ServiceActions({ app }: { app: SubAppSummary }) {
  const { selectedId, onSelect } = useContext(TrendContext)!
  const selected = selectedId === app.id
  const label = selected ? "查看全部应用趋势" : "查看" + app.name + "趋势"
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        type="button"
        size="icon-sm"
        variant="link"
        className="text-muted-foreground hover:text-foreground aria-pressed:border-current aria-pressed:text-foreground"
        aria-label={label}
        title={label}
        aria-pressed={selected}
        onClick={() => onSelect(selected ? "" : app.id)}
      >
        <ChartSplineIcon aria-hidden="true" />
      </Button>
      <Button
        size="icon-sm"
        variant="link"
        className="text-muted-foreground hover:text-foreground"
        nativeButton={false}
        render={<Link to={"/apps/" + app.id + "/events"} />}
        aria-label={app.name + "运行日志"}
        title="运行日志"
      >
        <ScrollTextIcon aria-hidden="true" />
      </Button>
    </div>
  )
}

const columns: ColumnDef<DataGridFeatures, ServiceRow>[] = [
  {
    id: "app",
    header: "应用",
    meta: {
      headerClassName: "w-[22%]",
      cellClassName: "@max-2xl/grid:col-span-2",
    },
    /** 以服务名称和图标链接到对应的应用详情。 */
    cell: ({ row }) => {
      const { app } = row.original
      const detail = app.statusDetail || app.slug
      return (
        <Link
          to={"/apps/" + app.id}
          className="group/link flex min-w-0 items-center gap-2.5 outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring"
        >
          <IconTile
            variant="elevated"
            size="sm"
            aria-hidden="true"
            className={cn(
              app.status === SUB_APP_STATUS.RUNNING && "text-success",
              app.status === SUB_APP_STATUS.UNHEALTHY && "text-destructive",
              app.status === SUB_APP_STATUS.UNKNOWN && "text-warning",
              app.status === SUB_APP_STATUS.SLEEPING && "text-info"
            )}
          >
            <AppIcon app={app} />
          </IconTile>
          <span className="flex min-w-0 flex-col">
            <span
              title={app.name}
              className="truncate font-medium group-hover/link:underline"
            >
              {app.name}
            </span>
            <span
              title={detail}
              className="truncate text-xs text-muted-foreground"
            >
              {detail}
            </span>
          </span>
        </Link>
      )
    },
  },
  {
    id: "status",
    header: "状态",
    meta: {
      headerClassName: "w-24",
      cellClassName: "@max-2xl/grid:text-right",
    },
    cell: ({ row }) => <AppStatusBadge status={row.original.app.status} />,
  },
  {
    id: "health",
    header: () => <HealthHeader />,
    meta: {
      cellClassName: "@max-2xl/grid:col-span-full @max-2xl/grid:row-start-2",
    },
    cell: ({ row }) => <HealthCell service={row.original} />,
  },
  {
    id: "requests",
    header: "24h 请求",
    meta: {
      headerClassName: "w-24 text-right",
      cellClassName: "text-right @max-2xl/grid:text-left",
    },
    cell: ({ row }) => (
      <span
        className="text-muted-foreground tabular-nums"
        title={row.original.app.requests24h.toLocaleString() + " 次请求"}
      >
        {formatCount(row.original.app.requests24h)}
        <span className="hidden @max-2xl/grid:inline"> 次请求</span>
      </span>
    ),
  },
  {
    id: "version",
    header: "版本",
    meta: {
      headerClassName: "w-20 text-right",
      cellClassName: "text-right",
    },
    cell: ({ row }) => {
      const { app } = row.original
      return (
        <Button
          variant="outline"
          size="xs"
          nativeButton={false}
          render={
            <Link
              to={"/apps/" + app.id + "/versions?tab=" + VERSION_TAB.RELEASES}
            />
          }
          aria-label={app.name + " 可部署版本"}
          title="可部署版本"
        >
          {app.liveRelease ? app.liveVersion : "部署"}
        </Button>
      )
    },
  },
  {
    id: "actions",
    header: "操作",
    meta: { headerClassName: "w-24 text-right", cellClassName: "text-right" },
    cell: ({ row }) => <ServiceActions app={row.original.app} />,
  },
]

/** 服务状态表支持状态筛选、搜索与跨行同步的 24 小时检查条。 */
export function ServiceStatusGrid({
  rows,
  selectedId,
  onSelect,
  status,
  onStatusChange,
}: {
  rows: ServiceRow[]
  selectedId?: string
  onSelect: (id: string) => void
  status: SubAppStatus | null
  onStatusChange: (status: SubAppStatus | null) => void
}) {
  const [query, setQuery] = useState("")
  const keyword = query.trim().toLowerCase()
  const statusOptions = useMemo(() => {
    const counts = new Map<SubAppStatus, number>()
    for (const { app } of rows) {
      counts.set(app.status, (counts.get(app.status) ?? 0) + 1)
    }
    return Object.values(SUB_APP_STATUS)
      .filter((value) => counts.has(value) || status === value)
      .map((value) => ({
        value,
        label: APP_STATUS_META[value].label,
        count: counts.get(value) ?? 0,
      }))
  }, [rows, status])
  const filtered = rows.filter(
    ({ app }) =>
      (!status || app.status === status) &&
      (!keyword ||
        app.name.toLowerCase().includes(keyword) ||
        app.slug.toLowerCase().includes(keyword))
  )
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 8 })
  // 自动刷新或切换筛选后，原来的末页可能已不存在。
  const lastPage = Math.max(
    0,
    Math.ceil(filtered.length / pagination.pageSize) - 1
  )
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: filtered,
    defaultColumn: { enableResizing: false, enableSorting: false },
    getRowId: ({ app }) => app.id,
    state: {
      pagination: {
        ...pagination,
        pageIndex: Math.min(pagination.pageIndex, lastPage),
      },
    },
    onPaginationChange: setPagination,
    autoResetPageIndex: false,
  })
  return (
    <TooltipProvider>
      <Card className="@container/grid min-w-0">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle>应用列表</CardTitle>
            <span className="text-xs text-muted-foreground">
              {
                rows.filter(({ app }) => app.status === SUB_APP_STATUS.RUNNING)
                  .length
              }{" "}
              / {rows.length} 运行中
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-2 @max-md/grid:w-full">
            {statusOptions.length > 1 && (
              <OptionSelect
                label="按状态筛选"
                value={status ?? ""}
                options={[
                  { value: "", label: "全部状态" },
                  ...statusOptions.map((item) => ({
                    value: item.value,
                    label: item.label + " " + item.count,
                  })),
                ]}
                onValueChange={(value) => {
                  onStatusChange(value || null)
                  table.firstPage()
                }}
              />
            )}
            <div className="relative min-w-0 flex-1">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                aria-label="搜索应用"
                placeholder="搜索应用或子域名"
                className="pl-8 @md/grid:w-52"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  table.firstPage()
                }}
              />
            </div>
          </div>
        </CardHeader>
        {filtered.length ? (
          <TrendContext.Provider value={{ selectedId, onSelect }}>
            <DataGrid
              table={table}
              recordCount={filtered.length}
              tableLayout={{ width: "auto", rowBorder: false }}
              tableClassNames={{
                base: "table-fixed border-t @max-2xl/grid:block",
                edgeCell: "first:ps-4 last:pe-4",
                header: "@max-2xl/grid:sr-only",
                body: "@max-2xl/grid:block @max-2xl/grid:divide-y @2xl/grid:[&>tr:not(:last-child)>td]:border-b",
                bodyRow: cn(
                  APP_GRID_ROW_CLASS,
                  "@max-2xl/grid:grid @max-2xl/grid:grid-cols-[minmax(0,1.5fr)_1fr_5.5rem] @max-2xl/grid:items-center"
                ),
              }}
              i18n={{
                labels: {
                  rowsPerPage: "每页",
                  paginationInfo: ({ from, to, count }) =>
                    from + "–" + to + "，共 " + count,
                  previousPage: "上一页",
                  nextPage: "下一页",
                  goToPage: (page) => "第 " + page + " 页",
                  paginationEllipsis: "更多页码",
                },
              }}
            >
              <DataGridTable />
              {filtered.length > 8 && (
                <CardContent>
                  <DataGridPagination
                    table={table}
                    recordCount={filtered.length}
                    recordLabel="个应用"
                  />
                </CardContent>
              )}
            </DataGrid>
          </TrendContext.Provider>
        ) : (
          <EmptyState
            title="没有匹配的应用"
            action="清除筛选"
            onAction={() => {
              setQuery("")
              onStatusChange(null)
              table.firstPage()
            }}
          />
        )}
      </Card>
    </TooltipProvider>
  )
}
