"use client"

import { useState } from "react"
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

export const PAGE_SIZES = [10, 15, 30, 50, 100]
const PAGE_GROUP_LIMIT = 5

/** 紧凑分页在窄屏保留当前页及前后翻页，避免挤占表体高度。 */
export function DataGridPagination<T extends object>({
  table,
  recordCount,
  recordLabel,
  compact = false,
}: {
  table: DataGridTableInstance<T>
  recordCount: number
  recordLabel: string
  compact?: boolean
}) {
  const { i18n, isLoading } = useDataGrid()
  const pageIndex = table.state.pagination.pageIndex
  const pageSize = table.state.pagination.pageSize
  // 空结果也保留分页按钮，筛选和加载时页脚不会折叠、挤动内容区。
  const pageCount = Math.max(1, table.getPageCount())
  // 手选后保留原来的自适应条数。移除当前选项会让 Select 在关闭时重置为初始值。
  const [savedCustomSize, setSavedCustomSize] = useState<number | null>(null)
  const customSize = PAGE_SIZES.includes(pageSize) ? savedCustomSize : pageSize
  const pageSizes =
    customSize === null
      ? PAGE_SIZES
      : [...PAGE_SIZES, customSize].sort((a, b) => a - b)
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
  const extraPageClassName = compact
    ? "hidden sm:inline-flex"
    : pageButtonClassName
  const arrowButtonClassName = `${pageButtonClassName} rtl:rotate-180`

  return (
    <div
      data-slot="data-grid-pagination"
      className={
        compact
          ? "flex flex-wrap items-center justify-between gap-2 tabular-nums"
          : "flex grow flex-col flex-wrap items-center justify-between gap-2.5 py-0 sm:flex-row"
      }
    >
      <div
        className={
          compact
            ? "flex items-center gap-2"
            : "order-2 flex flex-wrap items-center gap-2.5 pb-2.5 sm:order-1 sm:pb-0"
        }
      >
        <div
          className={
            compact
              ? "hidden text-sm text-muted-foreground sm:block"
              : "text-sm text-muted-foreground"
          }
        >
          {i18n.labels.rowsPerPage}
        </div>
        <Select
          disabled={isLoading}
          value={`${pageSize}`}
          onValueChange={(value) => {
            if (value === null) return
            setSavedCustomSize(customSize)
            table.setPageSize(Number(value))
          }}
        >
          <SelectTrigger
            aria-label={i18n.labels.rowsPerPage}
            className={compact ? "w-16" : "w-20"}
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

      <div
        className={
          compact
            ? "flex items-center gap-3"
            : "order-1 flex flex-col items-center justify-center gap-2.5 pt-2.5 sm:order-2 sm:flex-row sm:justify-end sm:pt-0"
        }
      >
        <div
          role="status"
          className={
            compact
              ? "text-xs text-nowrap text-muted-foreground"
              : "order-2 text-sm text-nowrap text-muted-foreground sm:order-1"
          }
        >
          {i18n.labels.paginationInfo({ from, to, count: recordCount })}{" "}
          {recordLabel}
        </div>

        <div className="order-1 flex items-center gap-1">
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
              className={extraPageClassName}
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
                    pageIndex === page
                      ? pageButtonClassName
                      : extraPageClassName,
                    "text-muted-foreground",
                    pageIndex === page && "bg-accent text-accent-foreground"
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
              className={extraPageClassName}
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
