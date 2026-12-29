import {
  useTable,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type OnChangeFn,
} from "@tanstack/react-table"
import { useId, useRef, useState, type ReactNode } from "react"
import { CircleHelpIcon } from "lucide-react"
import { cn } from "cn"
import { ViewModeTransition } from "@workbench/ui/view-mode-transition"
import {
  getRecordsGridProps,
  recordColumnHeaderVariants,
} from "@workbench/ui/records-grid"
import {
  DataGrid,
  dataGridFeatures,
  type DataGridFeatures,
} from "@/components/reui/data-grid/data-grid"
import { DataGridColumnHeader } from "@/components/reui/data-grid/data-grid-column-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DataGridScrollArea } from "@/components/reui/data-grid/data-grid-scroll-area"
import {
  DataGridTable,
  DataGridTableHeader,
} from "@/components/reui/data-grid/data-grid-table"
import { DataGridPagination } from "@/features/dashboard/components/data-grid-pagination"

import { useGridPageSize, resizeGridPage } from "../hooks/use-grid-page-size"
import { formatDateTime } from "@/lib/format-date-time"

export type RecordColumn<T extends object> = ColumnDef<DataGridFeatures, T> & {
  dataType?: "datetime"
}

export function RecordHint({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            aria-label={label}
            aria-describedby={id}
          />
        }
      >
        <CircleHelpIcon aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent
        id={id}
        role="tooltip"
        align="start"
        className="max-h-(--available-height) flex-col items-stretch"
      >
        <p className="min-h-0 min-w-0 overflow-y-auto break-words whitespace-pre-wrap">
          {children}
        </p>
      </TooltipContent>
    </Tooltip>
  )
}

/** 列表和网格共享滚动容器，加载状态与分页栏始终位于内容区底部。 */
export function RecordsGrid<T extends object>({
  records,
  viewMode,
  columns,
  empty,
  server,
  loading = false,
  children,
  firstRow,
  fillHeight = false,
  autoPageSize = true,
}: {
  records: T[]
  viewMode: string
  columns: RecordColumn<T>[]
  empty: ReactNode
  loading?: boolean
  children?: ReactNode
  firstRow?: ReactNode
  fillHeight?: boolean
  autoPageSize?: boolean
  server?: {
    total?: number
    pagination?: PaginationState
    onPaginationChange?: OnChangeFn<PaginationState>
    sorting: SortingState
    onSortingChange: OnChangeFn<SortingState>
  }
}) {
  const container = useRef<HTMLDivElement>(null)
  const [localPage, setLocalPage] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  })
  const pagination = server?.pagination ?? localPage
  const showEmpty = fillHeight && !loading && !firstRow && records.length === 0
  const setPagination = server?.onPaginationChange ?? setLocalPage
  const markManualPageSize = useGridPageSize(
    container,
    (size) => setPagination((current) => resizeGridPage(current, size)),
    loading || !autoPageSize,
    fillHeight
  )
  const table = useTable({
    features: dataGridFeatures,
    data: records,
    defaultColumn: { enableResizing: false, enableSorting: false },
    columns: columns.map<ColumnDef<DataGridFeatures, T>>((source) => {
      const definition: RecordColumn<T> =
        source.dataType === "datetime"
          ? {
              ...source,
              size: source.size ?? 192,
              cell: ({ getValue }) => (
                <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {formatDateTime(getValue())}
                </span>
              ),
            }
          : source
      const centered = definition.meta?.align === "center"
      const meta = {
        ...definition.meta,
        // DataGrid 不自动生成占位内容；留空会把加载态渲染成一排细线。
        skeleton: definition.meta?.skeleton ?? (
          <div
            className={cn(
              "flex min-h-7 items-center",
              centered && "justify-center"
            )}
          >
            <Skeleton
              className={
                definition.size && definition.size <= 64
                  ? "size-4"
                  : "h-4 w-3/4"
              }
            />
          </div>
        ),
        headerClassName: cn(
          centered ? "text-center" : "text-left",
          definition.meta?.headerClassName
        ),
        cellClassName: cn(
          centered ? "text-center" : "text-left",
          definition.meta?.cellClassName
        ),
      }
      if (typeof definition.header !== "string") return { ...definition, meta }
      const title = definition.header
      return {
        ...definition,
        meta,
        id:
          definition.id ??
          ("accessorKey" in definition
            ? String(definition.accessorKey)
            : title),
        header: ({ column }) => (
          <DataGridColumnHeader
            column={column}
            title={title}
            className={recordColumnHeaderVariants({ centered })}
          />
        ),
      }
    }),
    state: { pagination, ...(server ? { sorting: server.sorting } : {}) },
    /** 点击当前页时保留选择和重命名草稿。 */
    onPaginationChange: (next) => {
      const value = typeof next === "function" ? next(pagination) : next
      if (
        value.pageIndex === pagination.pageIndex &&
        value.pageSize === pagination.pageSize
      )
        return
      if (value.pageSize !== pagination.pageSize) markManualPageSize()
      setPagination(value)
    },
    ...(server
      ? {
          manualPagination: true,
          manualSorting: true,
          rowCount: server?.total ?? records.length,
          onSortingChange: server?.onSortingChange,
        }
      : {}),
    getRowId: (row, index) => ("id" in row ? String(row.id) : String(index)),
  })
  return (
    <TooltipProvider>
      <DataGrid
        table={table}
        recordCount={server?.total ?? records.length}
        isLoading={loading}
        emptyMessage={empty}
        {...getRecordsGridProps({ loading })}
        i18n={{
          labels: {
            sortAscending: "升序",
            sortDescending: "降序",
            empty: "暂无记录",
            loading: "加载中",
            rowsPerPage: "每页",
            paginationInfo: ({ from, to, count }) =>
              `${from}–${to}，共 ${count}`,
            previousPage: "上一页",
            nextPage: "下一页",
            goToPage: (page) => `第 ${page} 页`,
            paginationEllipsis: "更多页码",
          },
        }}
      >
        <div
          ref={container}
          aria-busy={loading}
          className={cn(
            "flex w-full min-w-0 flex-col",
            fillHeight && "min-h-0 flex-1"
          )}
        >
          {/* 保持表格状态和页脚常驻，网格额外留白随内容一起退出。 */}
          <ViewModeTransition
            value={viewMode}
            className={children != null ? "mt-2" : undefined}
          >
            <div
              data-slot="grid-content"
              key={pagination.pageIndex + ":" + pagination.pageSize}
              className={cn(
                "flex min-w-0 flex-col",
                fillHeight && "min-h-0 flex-1 overflow-auto"
              )}
            >
              {children ?? (
                <div
                  className={cn(
                    "min-w-0 shrink-0",
                    showEmpty && "flex flex-1 flex-col"
                  )}
                >
                  <DataGridScrollArea>
                    {showEmpty ? (
                      <DataGridTableHeader />
                    ) : (
                      <DataGridTable firstRow={firstRow} />
                    )}
                  </DataGridScrollArea>
                  {/* 空态使用剩余内容区，避免困在表格的一行里或随列宽横移。 */}
                  {showEmpty && (
                    <div className="flex flex-1 flex-col items-center justify-center text-center">
                      {empty}
                    </div>
                  )}
                </div>
              )}
            </div>
          </ViewModeTransition>
          <footer className="shrink-0 border-t px-3 py-2 sm:px-4">
            <DataGridPagination
              table={table}
              recordCount={server?.total ?? records.length}
              recordLabel="项"
            />
          </footer>
        </div>
      </DataGrid>
    </TooltipProvider>
  )
}
