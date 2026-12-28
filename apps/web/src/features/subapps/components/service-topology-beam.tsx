import { useMemo, useState } from "react"
import { Link } from "react-router"
import {
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HistoryIcon,
} from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"

import {
  IntegrationBeam,
  type BeamTool,
  type BeamToolState,
} from "@/components/ui/integration-beam"
import { formatPercent } from "../model/format"
import { SUB_APP_STATUS } from "../model/types"
import { AppIcon } from "./app-icon"
import type { ServiceRow } from "./service-status-grid"
import { AppStatusBadge } from "./status-badges"

const PAGE_SIZE = 6

/** 将应用运行状态映射为拓扑连线状态。 */
function toBeamState(status: ServiceRow["app"]["status"]): BeamToolState {
  if (status === SUB_APP_STATUS.UNHEALTHY || status === SUB_APP_STATUS.FAILED) {
    return "down"
  }
  if (status === SUB_APP_STATUS.UNKNOWN) return "degraded"
  if (status === SUB_APP_STATUS.STOPPED || status === SUB_APP_STATUS.DRAFT) {
    return "paused"
  }
  return "healthy"
}

/** 基于官方 IntegrationBeam 的双向服务拓扑：每页最多 6 个节点（每侧 3 个），超出按关注度分页切换。 */
export function ServiceTopologyBeam({ rows }: { rows: ServiceRow[] }) {
  const [page, setPage] = useState(0)
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null)
  const [selectedIndex, setSelectedIndex] = useState<number>(0)

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const pageRows = useMemo(
    () => rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [rows, safePage]
  )

  const { left, right, orderedRows } = useMemo(() => {
    const leftItems: ServiceRow[] = []
    const rightItems: ServiceRow[] = []
    pageRows.forEach((row, index) => {
      if (index % 2 === 0) leftItems.push(row)
      else rightItems.push(row)
    })

    /** 把应用图标和运行状态放入拓扑节点。 */
    const toTool = (row: ServiceRow): BeamTool => {
      const { app, availability } = row
      return {
        name: app.name,
        state: toBeamState(app.status),
        detail:
          availability !== null
            ? formatPercent(availability)
            : app.liveRelease
              ? app.liveVersion
              : "未部署",
        logo: (
          <span
            className={cn(
              "flex size-7 items-center justify-center [&>svg]:size-6",
              app.status === SUB_APP_STATUS.RUNNING && "text-success",
              app.status === SUB_APP_STATUS.UNHEALTHY && "text-destructive",
              app.status === SUB_APP_STATUS.UNKNOWN && "text-warning",
              app.status === SUB_APP_STATUS.SLEEPING && "text-info",
              (app.status === SUB_APP_STATUS.STOPPED ||
                app.status === SUB_APP_STATUS.DRAFT) &&
                "text-muted-foreground"
            )}
          >
            <AppIcon app={app} />
          </span>
        ),
      }
    }

    return {
      left: leftItems.map(toTool),
      right: rightItems.map(toTool),
      orderedRows: [...leftItems, ...rightItems],
    }
  }, [pageRows])

  const selected =
    (focusedIndex !== null ? orderedRows[focusedIndex] : undefined) ??
    orderedRows[selectedIndex] ??
    orderedRows[0]

  /** 切换拓扑分组并重置当前聚焦与选中索引。 */
  function goToPage(nextPage: number) {
    setPage(nextPage)
    setFocusedIndex(null)
    setSelectedIndex(0)
  }

  return (
    <div className="min-w-0 tabular-nums">
      <div
        className="relative flex flex-1 flex-col items-center justify-center px-6 py-8"
        style={{
          backgroundImage:
            "radial-gradient(color-mix(in oklch, var(--foreground) 10%, transparent) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        <div className="absolute top-3 left-4 flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            工作台网关
          </span>
          {totalPages > 1 && (
            <span className="text-xs text-muted-foreground">
              共 {rows.length} 个
            </span>
          )}
        </div>

        {totalPages > 1 && (
          <div className="absolute top-2 right-3 z-10 flex items-center gap-1">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={safePage === 0}
              aria-label="上一组应用"
              onClick={() => goToPage(safePage - 1)}
            >
              <ChevronLeftIcon aria-hidden="true" />
            </Button>
            <span className="min-w-8 text-center text-xs text-muted-foreground">
              {safePage + 1}/{totalPages}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={safePage >= totalPages - 1}
              aria-label="下一组应用"
              onClick={() => goToPage(safePage + 1)}
            >
              <ChevronRightIcon aria-hidden="true" />
            </Button>
          </div>
        )}

        <div className="w-full max-w-lg">
          <IntegrationBeam
            key={safePage}
            bidirectional
            hideChip
            left={left}
            right={right}
            center={{ name: "工作台网关" }}
            onFocusChange={setFocusedIndex}
            onSelect={setSelectedIndex}
          />
        </div>
      </div>

      {selected && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium">
              {selected.app.name}
            </span>
            <AppStatusBadge status={selected.app.status} />
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
            <span>可用率 {formatPercent(selected.availability)}</span>
            {selected.failures > 0 && (
              <Button
                size="xs"
                variant="ghost"
                nativeButton={false}
                render={<Link to={"/apps/" + selected.app.id + "/events"} />}
              >
                <HistoryIcon aria-hidden="true" />
                日志
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              nativeButton={false}
              render={<Link to={"/apps/" + selected.app.id} />}
            >
              详情
              <ArrowUpRightIcon aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
