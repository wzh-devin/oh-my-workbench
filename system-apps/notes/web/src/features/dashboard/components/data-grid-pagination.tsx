"use client"

import {
  useDataGrid,
  type DataGridTableInstance,
} from "@/components/reui/data-grid/data-grid"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export const PAGE_SIZES = [5, 10, 15, 30, 50, 100]
const PAGE_GROUP_LIMIT = 5

/** 页码始终可用，窄屏保留页容量、当前页和前后翻页。 */
export function DataGridPagination<T extends object>({
  table,
  recordCount,
  recordLabel,
}: {
  table: DataGridTableInstance<T>
  recordCount: number
  recordLabel: string
}) {
  const { i18n, isLoading } = useDataGrid()
  const pageIndex = table.state.pagination.pageIndex
  const pageSize = table.state.pagination.pageSize
  // 空结果也保留分页按钮，筛选和加载时页脚不会折叠、挤动内容区。
  const pageCount = Math.max(1, table.getPageCount())
  const pageSizes = [...new Set([...PAGE_SIZES, pageSize])].sort(
    (a, b) => a - b
  )
  const from = recordCount === 0 ? 0 : pageIndex * pageSize + 1
  const to = Math.min((pageIndex + 1) * pageSize, recordCount)
  const currentGroupStart =
    Math.floor(Math.min(pageIndex, pageCount - 1) / PAGE_GROUP_LIMIT) *
    PAGE_GROUP_LIMIT
  const currentGroupEnd = Math.min(
    currentGroupStart + PAGE_GROUP_LIMIT,
    pageCount
  )
  const pageButtonClassName = "text-sm"
  const arrowButtonClassName = `${pageButtonClassName} rtl:rotate-180`

  return (
    <div
      data-slot="data-grid-pagination"
      className="flex flex-wrap items-center justify-between gap-2 tabular-nums"
    >
      <div className="flex items-center gap-2">
        <div className="hidden text-sm text-muted-foreground sm:block">
          {i18n.labels.rowsPerPage}
        </div>
        <Select
          disabled={isLoading}
          value={`${pageSize}`}
          onValueChange={(value) => {
            if (value !== null) table.setPageSize(Number(value))
          }}
        >
          <SelectTrigger
            aria-label={i18n.labels.rowsPerPage}
            className="w-16"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent side="top" className="min-w-18">
            <SelectGroup>
              {pageSizes.map((size) => (
                <SelectItem key={size} value={`${size}`}>
                  {size}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-3">
        <div
          role="status"
          className="text-xs text-nowrap text-muted-foreground"
        >
          {i18n.labels.paginationInfo({ from, to, count: recordCount })}{" "}
          {recordLabel}
        </div>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className={arrowButtonClassName}
            onClick={() => table.previousPage()}
            disabled={isLoading || !table.getCanPreviousPage()}
          >
            <span className="sr-only">{i18n.labels.previousPage}</span>
            <ChevronLeftIcon className="size-4" />
          </Button>

          {currentGroupStart > 0 ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="hidden sm:inline-flex"
              aria-label={i18n.labels.paginationEllipsis}
              disabled={isLoading}
              onClick={() => table.setPageIndex(currentGroupStart - 1)}
            >
              ...
            </Button>
          ) : null}

          {Array.from(
            { length: currentGroupEnd - currentGroupStart },
            (_, index) => {
              const page = currentGroupStart + index

              return (
                <Button
                  type="button"
                  key={page}
                  size="icon-sm"
                  variant="ghost"
                  className={cn(
                    pageButtonClassName,
                    "text-muted-foreground",
                    pageIndex === page
                      ? "bg-accent font-medium text-accent-foreground"
                      : "hidden sm:inline-flex"
                  )}
                  aria-label={i18n.labels.goToPage(page + 1)}
                  aria-current={pageIndex === page ? "page" : undefined}
                  disabled={isLoading || recordCount === 0}
                  onClick={() => table.setPageIndex(page)}
                >
                  {page + 1}
                </Button>
              )
            }
          )}

          {currentGroupEnd < pageCount ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="hidden sm:inline-flex"
              aria-label={i18n.labels.paginationEllipsis}
              disabled={isLoading}
              onClick={() => table.setPageIndex(currentGroupEnd)}
            >
              ...
            </Button>
          ) : null}

          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className={arrowButtonClassName}
            onClick={() => table.nextPage()}
            disabled={isLoading || !table.getCanNextPage()}
          >
            <span className="sr-only">{i18n.labels.nextPage}</span>
            <ChevronRightIcon className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
