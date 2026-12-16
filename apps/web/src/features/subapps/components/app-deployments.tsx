import { useMemo, useState } from "react"
import { useNavigate } from "react-router"
import { useTable, type ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  GitBranchIcon,
  HistoryIcon,
  RotateCcwIcon,
  SearchIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import {
  DataGrid,
  dataGridFeatures,
  type DataGridFeatures,
} from "@/components/reui/data-grid/data-grid"
import { DataGridColumnHeader } from "@/components/reui/data-grid/data-grid-column-header"
import { DataGridScrollArea } from "@/components/reui/data-grid/data-grid-scroll-area"
import { DataGridTable } from "@/components/reui/data-grid/data-grid-table"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"

import { subAppsApi } from "../api/subapps-api"
import {
  formatRepoSlug,
  stripAnsi,
  useCicdConfig,
} from "../model/cicd-store"
import {
  RUNTIME_LABEL,
  STEP_LABEL,
  formatRelative,
} from "../model/format"
import {
  DEPLOYMENT_STATUS,
  STEP_STATUS,
  STORAGE_KIND,
  type Deployment,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { RegionError } from "./region-error"
import { DeploymentStatusBadge } from "./status-badges"

const STEP_VARIANT = {
  [STEP_STATUS.DONE]: { label: "完成", variant: "success-light" },
  [STEP_STATUS.FAILED]: { label: "失败", variant: "destructive-light" },
  [STEP_STATUS.SKIPPED]: { label: "跳过", variant: "secondary" },
} as const

const STATUS_FILTER = {
  ALL: "all",
  LIVE: DEPLOYMENT_STATUS.LIVE,
  RUNNING: DEPLOYMENT_STATUS.RUNNING,
  SUPERSEDED: DEPLOYMENT_STATUS.SUPERSEDED,
  FAILED: DEPLOYMENT_STATUS.FAILED,
} as const

const STATUS_FILTER_LABEL: Record<string, string> = {
  [STATUS_FILTER.ALL]: "全部状态",
  [STATUS_FILTER.LIVE]: "线上",
  [STATUS_FILTER.RUNNING]: "部署中",
  [STATUS_FILTER.SUPERSEDED]: "已替代",
  [STATUS_FILTER.FAILED]: "失败",
}

/** 一次部署从开始到结束的耗时。 */
function duration(deployment: Deployment) {
  if (!deployment.finishedAt) return "—"
  const ms =
    new Date(deployment.finishedAt).getTime() -
    new Date(deployment.createdAt).getTime()
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

/** 生成单行展示的部署说明，自动清理 ANSI 转义码。 */
function deploymentSummary(deployment: Deployment) {
  if (deployment.status === DEPLOYMENT_STATUS.FAILED) {
    return stripAnsi(deployment.error) || "部署失败"
  }
  if (deployment.trigger === "rollback") {
    return `回滚到 #${deployment.rollbackOf}`
  }
  return "发布上线"
}

/** 部署记录表格列：固定列宽并约束单元格溢出，避免长报错遮挡后续列。 */
function createColumns(actions: {
  onDetail: (d: Deployment) => void
  onRollback: (d: Deployment) => void
}): ColumnDef<DataGridFeatures, Deployment>[] {
  return [
    {
      id: "number",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="部署" />
      ),
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5 tabular-nums">
          <span className="font-medium">#{row.original.number}</span>
          <span className="text-xs text-muted-foreground">
            r{row.original.releaseNumber} · v{row.original.configNumber}
          </span>
        </div>
      ),
      size: 112,
    },
    {
      id: "status",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="状态" />
      ),
      cell: ({ row }) => <DeploymentStatusBadge status={row.original.status} />,
      size: 92,
    },
    {
      id: "summary",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="变更说明 / 错误摘要" />
      ),
      cell: ({ row }) => {
        const d = row.original
        const text = deploymentSummary(d)
        return (
          <div className="min-w-0 max-w-full overflow-hidden">
            <span
              title={text}
              className={
                d.status === DEPLOYMENT_STATUS.FAILED
                  ? "block truncate text-destructive"
                  : "block truncate text-muted-foreground"
              }
            >
              {text}
            </span>
          </div>
        )
      },
      size: 320,
    },
    {
      id: "time",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="时间与耗时" />
      ),
      cell: ({ row }) => (
        <span
          className="block truncate text-xs text-muted-foreground tabular-nums"
          title={formatDateTime(row.original.createdAt)}
        >
          {formatRelative(row.original.createdAt)} · {duration(row.original)}
        </span>
      ),
      size: 156,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">操作</span>,
      cell: ({ row }) => (
        <div className="flex justify-end gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation()
              actions.onDetail(row.original)
            }}
          >
            详情
          </Button>
          {row.original.status === DEPLOYMENT_STATUS.SUPERSEDED && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={(e) => {
                e.stopPropagation()
                actions.onRollback(row.original)
              }}
            >
              回滚
            </Button>
          )}
        </div>
      ),
      size: 124,
    },
  ]
}

/** 部署页：当前生产环境概览、可筛选部署记录表、详情抽屉与一键回滚。 */
export function AppDeployments() {
  const { app, reload: reloadApp } = useAppContext()
  const navigate = useNavigate()
  const { config: cicd } = useCicdConfig(app.id)

  const deployments = useResource(
    (signal) => subAppsApi.deployments(app.id, signal),
    [app.id, app.liveDeploymentId]
  )
  const configs = useResource(
    (signal) => subAppsApi.configs(app.id, signal),
    [app.id, app.liveDeploymentId]
  )

  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>(STATUS_FILTER.ALL)
  const [detail, setDetail] = useState<Deployment | null>(null)
  const [rollbackTarget, setRollbackTarget] = useState<Deployment | null>(null)
  const [rollingBack, setRollingBack] = useState(false)

  const liveDeployment = useMemo(
    () =>
      deployments.data?.find((d) => d.status === DEPLOYMENT_STATUS.LIVE) ??
      null,
    [deployments.data]
  )

  const filteredDeployments = useMemo(() => {
    const list = deployments.data ?? []
    const needle = query.trim().toLowerCase()
    return list.filter((item) => {
      if (statusFilter !== STATUS_FILTER.ALL && item.status !== statusFilter) {
        return false
      }
      if (!needle) return true
      const hay = [
        `#${item.number}`,
        `r${item.releaseNumber}`,
        `v${item.configNumber}`,
        deploymentSummary(item),
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(needle)
    })
  }, [deployments.data, query, statusFilter])

  const columns = useMemo(
    () => createColumns({ onDetail: setDetail, onRollback: setRollbackTarget }),
    []
  )
  const table = useTable({
    features: dataGridFeatures,
    data: filteredDeployments,
    columns,
    getRowId: (row) => row.id,
  })

  const rollback = async () => {
    if (!rollbackTarget) return
    setRollingBack(true)
    try {
      const result = await subAppsApi.rollback(app.id, rollbackTarget.id)
      if (result.status === DEPLOYMENT_STATUS.LIVE)
        toast.success(`已回滚到 #${rollbackTarget.number}`)
      else toast.error(`回滚失败：${stripAnsi(result.error)}`)
      setRollbackTarget(null)
      setDetail(null)
      await Promise.all([reloadApp(), deployments.reload()])
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "回滚失败")
    } finally {
      setRollingBack(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>当前生产环境</CardTitle>
              {liveDeployment ? (
                <Badge variant="success-light">线上 #{liveDeployment.number}</Badge>
              ) : (
                <Badge variant="secondary">尚未上线</Badge>
              )}
              {cicd.repoUrl && (
                <Badge variant="outline">
                  <GitBranchIcon aria-hidden="true" />
                  {formatRepoSlug(cicd.repoUrl)} · {cicd.branch}
                </Badge>
              )}
            </div>
            <CardDescription>
              {liveDeployment
                ? [
                    `Release r${liveDeployment.releaseNumber}`,
                    `配置 v${liveDeployment.configNumber}`,
                    app.runtime ? RUNTIME_LABEL[app.runtime] : null,
                    `${formatRelative(liveDeployment.createdAt)}上线`,
                    `耗时 ${duration(liveDeployment)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "关联 GitHub 仓库或上传部署包即可开始第一次部署。"}
            </CardDescription>
          </div>
          <CardAction>
            <div className="flex items-center gap-2">
              {liveDeployment && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDetail(liveDeployment)}
                >
                  构建步骤
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => navigate(`/apps/${app.id}/versions`)}
              >
                <HistoryIcon aria-hidden="true" />
                版本控制
              </Button>
            </div>
          </CardAction>
        </CardHeader>
        {deployments.loading && !deployments.data && (
          <CardContent>
            <Skeleton className="h-10 w-full" />
          </CardContent>
        )}
      </Card>

      <Card className="gap-0 pb-0">
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-0.5">
            <CardTitle>部署记录</CardTitle>
            <CardDescription>
              每次部署绑定 Release 与配置版本，回滚时两者一起恢复。
            </CardDescription>
          </div>
          <CardAction>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索部署号、版本或摘要…"
                  aria-label="搜索部署记录"
                  className="w-48 pl-8"
                />
              </div>
              <Select
                value={statusFilter}
                onValueChange={(value) =>
                  setStatusFilter(value ?? STATUS_FILTER.ALL)
                }
              >
                <SelectTrigger size="sm" aria-label="按状态筛选">
                  <SelectValue>
                    {STATUS_FILTER_LABEL[statusFilter] ?? "全部状态"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={STATUS_FILTER.ALL}>全部状态</SelectItem>
                  <SelectItem value={STATUS_FILTER.LIVE}>线上</SelectItem>
                  <SelectItem value={STATUS_FILTER.RUNNING}>部署中</SelectItem>
                  <SelectItem value={STATUS_FILTER.SUPERSEDED}>
                    已替代
                  </SelectItem>
                  <SelectItem value={STATUS_FILTER.FAILED}>失败</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardAction>
        </CardHeader>
        {deployments.error ? (
          <div className="px-4 pb-4">
            <RegionError
              message={deployments.error}
              onRetry={() => void deployments.reload()}
            />
          </div>
        ) : (
          <DataGrid
            table={table}
            recordCount={filteredDeployments.length}
            isLoading={deployments.loading && !deployments.data}
            emptyMessage={
              deployments.data?.length
                ? "没有匹配当前筛选条件的部署记录"
                : "还没有部署记录，点击上方「上传部署包」或「关联 GitHub」开始第一次部署"
            }
            onRowClick={setDetail}
            tableLayout={{ rowBorder: true, width: "fixed" }}
            tableClassNames={{ edgeCell: "first:ps-4 last:pe-4" }}
          >
            <DataGridScrollArea>
              <DataGridTable />
            </DataGridScrollArea>
          </DataGrid>
        )}
      </Card>

      <Sheet open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <SheetContent className="sm:max-w-lg">
          {detail && (
            <>
              <SheetHeader className="border-b">
                <div className="flex items-center gap-2">
                  <SheetTitle className="tabular-nums">
                    部署 #{detail.number}
                  </SheetTitle>
                  <DeploymentStatusBadge status={detail.status} />
                </div>
                <SheetDescription className="tabular-nums">
                  r{detail.releaseNumber} · 配置 v{detail.configNumber} ·{" "}
                  {detail.deployedBy} · {formatDateTime(detail.createdAt)} ·{" "}
                  {duration(detail)}
                </SheetDescription>
              </SheetHeader>

              <ScrollArea className="min-h-0 flex-1 px-4">
                <div className="flex flex-col gap-4 py-2">
                  {detail.status === DEPLOYMENT_STATUS.FAILED &&
                    detail.error && (
                      <Alert variant="destructive">
                        <AlertTriangleIcon aria-hidden="true" />
                        <AlertTitle>部署失败原因</AlertTitle>
                        <AlertDescription className="font-mono text-xs break-all whitespace-pre-wrap">
                          {stripAnsi(detail.error)}
                        </AlertDescription>
                      </Alert>
                    )}

                  <div className="flex flex-col gap-2">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      流水线步骤
                    </h3>
                    <ol className="flex flex-col divide-y border-y">
                      {detail.steps.map((step) => (
                        <li
                          key={step.name}
                          className="flex items-start gap-3 py-3 text-sm"
                        >
                          <Badge variant={STEP_VARIANT[step.status].variant}>
                            {STEP_VARIANT[step.status].label}
                          </Badge>
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="font-medium">
                              {STEP_LABEL[step.name] ?? step.name}
                            </span>
                            {step.detail && (
                              <span className="font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
                                {stripAnsi(step.detail)}
                              </span>
                            )}
                          </div>
                          {step.status !== STEP_STATUS.SKIPPED && (
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              {step.durationMs} ms
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              </ScrollArea>

              <SheetFooter className="flex-row items-center justify-between border-t">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDetail(null)
                    navigate(`/apps/${app.id}/versions`)
                  }}
                >
                  查看版本详情
                  <ArrowUpRightIcon aria-hidden="true" />
                </Button>
                {detail.status === DEPLOYMENT_STATUS.SUPERSEDED && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setRollbackTarget(detail)}
                  >
                    <RotateCcwIcon aria-hidden="true" />
                    回滚到此版本
                  </Button>
                )}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={!!rollbackTarget}
        onOpenChange={(open) => !open && !rollingBack && setRollbackTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              回滚到部署 #{rollbackTarget?.number}？
            </AlertDialogTitle>
            <AlertDialogDescription>
              代码回到 r{rollbackTarget?.releaseNumber}，配置回到 v
              {rollbackTarget?.configNumber}。
              检查通过后才切换流量，失败时保持当前线上版本。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {configs.data?.some(
            (c) => c.storage.kind === STORAGE_KIND.POSTGRES
          ) && (
            <Alert variant="warning">
              <AlertTriangleIcon aria-hidden="true" />
              <AlertDescription>
                外部数据库的结构不会随回滚恢复。
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rollingBack}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={rollingBack}
              onClick={() => void rollback()}
            >
              {rollingBack ? "回滚中…" : "回滚"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
