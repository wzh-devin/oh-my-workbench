import {
  useTable,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type OnChangeFn,
} from "@tanstack/react-table"
import { useId, useEffect, useState, type ReactNode } from "react"
import { CircleHelpIcon } from "lucide-react"
import { cn } from "cn"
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

import { formatDateTime } from "@/lib/format-date-time"

export type RecordColumn<T extends object> = ColumnDef<DataGridFeatures, T> & {
  dataType?: "datetime"
}

/** 用键盘或指针查看单元格的完整内容。 */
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

/** 表体独立滚动，切页回到顶部，分页控件始终留在底部。 */
export function RecordsGrid<T extends object>({
  records,
  columns,
  empty,
  server,
  loading = false,
  failed = false,
}: {
  records: T[]
  columns: RecordColumn<T>[]
  empty: ReactNode
  loading?: boolean
  failed?: boolean

  server?: {
    total: number
    pagination: PaginationState
    onPaginationChange: OnChangeFn<PaginationState>
    sorting: SortingState
    onSortingChange: OnChangeFn<SortingState>
  }
}) {
  const [localPage, setLocalPage] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 15,
  })
  const pagination = server?.pagination ?? localPage
  const setPagination = server?.onPaginationChange ?? setLocalPage
  const total = server?.total ?? records.length
  const showEmpty = !loading && records.length === 0
  // 末页的最后一条被移除后回到可用页，避免拿加载期间的临时总数重置页码。
  useEffect(() => {
    const last = Math.max(0, Math.ceil(total / pagination.pageSize) - 1)
    if (!loading && !failed && pagination.pageIndex > last) {
      setPagination({ ...pagination, pageIndex: last })
    }
  }, [loading, failed, total, pagination, setPagination])
  const table = useTable({
    features: dataGridFeatures,
    data: records,
    defaultColumn: { enableResizing: false, enableSorting: false },
    columns: columns.map<ColumnDef<DataGridFeatures, T>>((source) => {
      const definition: RecordColumn<T> =
        source.dataType === "datetime"
          ? {
              ...source,
              size: source.size ?? 168,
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
    ...(server
      ? {
          manualPagination: true,
          manualSorting: true,
          rowCount: total,
          onSortingChange: server.onSortingChange,
        }
      : {}),
    /** 重复点击当前页时保留焦点和行内草稿。 */
    onPaginationChange: (next) => {
      const value = typeof next === "function" ? next(pagination) : next
      if (
        value.pageIndex !== pagination.pageIndex ||
        value.pageSize !== pagination.pageSize
      )
        setPagination(value)
    },
    getRowId: (row, index) => ("id" in row ? String(row.id) : String(index)),
  })
  return (
    <TooltipProvider>
      <DataGrid
        table={table}
        recordCount={total}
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
          aria-busy={loading}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <div
            data-slot="grid-content"
            key={pagination.pageIndex + ":" + pagination.pageSize}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto"
          >
            <div
              className={cn(
                "min-w-0 shrink-0",
                showEmpty && "flex flex-1 flex-col"
              )}
            >
              <DataGridScrollArea>
                {showEmpty ? <DataGridTableHeader /> : <DataGridTable />}
              </DataGridScrollArea>
              {showEmpty && (
                <div className="flex flex-1 flex-col items-center justify-center text-center">
                  {empty}
                </div>
              )}
            </div>
          </div>
          <footer className="shrink-0 border-t px-3 py-2 sm:px-4">
            <DataGridPagination
              table={table}
              recordCount={total}
              recordLabel="项"
            />
          </footer>
        </div>
      </DataGrid>
    </TooltipProvider>
  )
}
