import { useMemo, useState } from "react"
import { Link, useNavigate } from "react-router"
import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowUpRightIcon,
  BlocksIcon,
  ClockIcon,
  GlobeIcon,
  PauseCircleIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ServerIcon,
} from "lucide-react"

import type { InnerNavSection } from "@/components/app-shell/data"
import { HeaderActions } from "@/components/app-shell/header-actions"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { DataGridColumnHeader } from "@/components/reui/data-grid/data-grid-column-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  EmptyState,
  WorkbenchNavigation,
} from "@/features/workbench/components/components"
import {
  RecordsGrid,
  type RecordColumn,
} from "@/features/workbench/components/records-grid"

import { subAppsApi } from "../api/subapps-api"
import {
  DEPLOYMENT_STATUS_META,
  RUNTIME_LABEL,
  formatCount,
  formatPercent,
  formatRelative,
} from "../model/format"
import {
  SUB_APP_RUNTIME,
  SUB_APP_STATUS,
  type SubAppSummary,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { CreateAppDialog } from "./create-app-dialog"
import { RegionError } from "./region-error"
import { AppStatusBadge } from "./status-badges"

const APP_SCOPE = {
  ALL: "all",
  RUNNING: "running",
  ATTENTION: "attention",
  PENDING: "pending",
  STOPPED: "stopped",
  RUNTIME_DENO: "runtime:deno",
  RUNTIME_STATIC: "runtime:static",
} as const
type AppScope = (typeof APP_SCOPE)[keyof typeof APP_SCOPE]

const SCOPE_TITLE: Record<AppScope, string> = {
  [APP_SCOPE.ALL]: "全部应用",
  [APP_SCOPE.RUNNING]: "运行中",
  [APP_SCOPE.ATTENTION]: "异常应用",
  [APP_SCOPE.PENDING]: "待部署",
  [APP_SCOPE.STOPPED]: "已停用",
  [APP_SCOPE.RUNTIME_DENO]: "Deno 应用",
  [APP_SCOPE.RUNTIME_STATIC]: "静态站点",
}

/** 按侧栏所选分类过滤子应用。 */
function matchScope(app: SubAppSummary, scope: AppScope): boolean {
  switch (scope) {
    case APP_SCOPE.RUNNING:
      return app.status === SUB_APP_STATUS.RUNNING
    case APP_SCOPE.ATTENTION:
      return (
        app.status === SUB_APP_STATUS.UNHEALTHY ||
        app.status === SUB_APP_STATUS.FAILED
      )
    case APP_SCOPE.PENDING:
      return app.pendingRelease > 0 || app.status === SUB_APP_STATUS.DRAFT
    case APP_SCOPE.STOPPED:
      return app.status === SUB_APP_STATUS.STOPPED
    case APP_SCOPE.RUNTIME_DENO:
      return app.runtime === SUB_APP_RUNTIME.DENO
    case APP_SCOPE.RUNTIME_STATIC:
      return app.runtime === SUB_APP_RUNTIME.STATIC
    default:
      return true
  }
}

/** 应用列表表格列，复用平台 RecordsGrid 规范。 */
function createColumns(domain: string): RecordColumn<SubAppSummary>[] {
  return [
    {
      id: "name",
      accessorKey: "name",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="应用" />
      ),
      cell: ({ row }) => (
        <Link
          to={`/apps/${row.original.id}`}
          className="group flex min-w-0 flex-col gap-0.5"
        >
          <span className="truncate font-medium text-foreground group-hover:underline">
            {row.original.name}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {domain ? `${row.original.slug}.${domain}` : row.original.slug}
          </span>
        </Link>
      ),
      size: 240,
      enableSorting: true,
    },
    {
      id: "status",
      accessorKey: "status",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="状态" />
      ),
      cell: ({ row }) => <AppStatusBadge status={row.original.status} />,
      size: 100,
    },
    {
      id: "runtime",
      accessorKey: "runtime",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="运行档" />
      ),
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.runtime ? RUNTIME_LABEL[row.original.runtime] : "—"}
        </span>
      ),
      size: 92,
    },
    {
      id: "live",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="线上版本" />
      ),
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5 tabular-nums">
          <span>
            {row.original.liveRelease
              ? `r${row.original.liveRelease} · 配置 v${row.original.liveConfig}`
              : "—"}
          </span>
          {row.original.pendingRelease > 0 && (
            <Badge variant="info-light">
              r{row.original.pendingRelease} 待部署
            </Badge>
          )}
        </div>
      ),
      size: 190,
    },
    {
      id: "availability",
      accessorKey: "availability",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="7 天可用率" />
      ),
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatPercent(row.original.availability)}
        </span>
      ),
      size: 108,
      enableSorting: true,
    },
    {
      id: "requests24h",
      accessorKey: "requests24h",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="24 小时请求" />
      ),
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatCount(row.original.requests24h)}
        </span>
      ),
      size: 112,
      enableSorting: true,
    },
    {
      id: "lastDeployment",
      header: ({ column }) => (
        <DataGridColumnHeader column={column} title="最近部署" />
      ),
      cell: ({ row }) => {
        const last = row.original.lastDeployment
        if (!last) return <span className="text-muted-foreground">—</span>
        return (
          <span className="text-muted-foreground tabular-nums">
            #{last.number} {DEPLOYMENT_STATUS_META[last.status].label} ·{" "}
            {formatRelative(last.createdAt)}
          </span>
        )
      },
      size: 180,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">操作</span>,
      cell: ({ row }) => (
        <div className="flex justify-end">
          <Button
            size="xs"
            variant="ghost"
            nativeButton={false}
            render={<Link to={`/apps/${row.original.id}`} />}
          >
            管理
            <ArrowUpRightIcon aria-hidden="true" />
          </Button>
        </div>
      ),
      size: 84,
    },
  ]
}

/** 应用列表：左侧模块分类导航 + 右侧全高统一表格。 */
export function AppsPage() {
  const navigate = useNavigate()
  const { data, error, loading, reload } = useResource(
    (signal) => subAppsApi.list(signal),
    []
  )
  const [scope, setScope] = useState<AppScope>(APP_SCOPE.ALL)
  const [query, setQuery] = useState("")
  const [createOpen, setCreateOpen] = useState(false)

  const all = useMemo(() => data?.items ?? [], [data])

  const navSections = useMemo<InnerNavSection[]>(
    () => [
      {
        id: "status",
        title: "状态",
        items: [
          {
            id: APP_SCOPE.ALL,
            label: "全部应用",
            icon: <BlocksIcon aria-hidden="true" />,
            badge: all.length,
          },
          {
            id: APP_SCOPE.RUNNING,
            label: "运行中",
            icon: <ActivityIcon aria-hidden="true" />,
            badge: all.filter((a) => matchScope(a, APP_SCOPE.RUNNING)).length,
          },
          {
            id: APP_SCOPE.ATTENTION,
            label: "异常",
            icon: <AlertTriangleIcon aria-hidden="true" />,
            badge: all.filter((a) => matchScope(a, APP_SCOPE.ATTENTION)).length,
          },
          {
            id: APP_SCOPE.PENDING,
            label: "待部署",
            icon: <ClockIcon aria-hidden="true" />,
            badge: all.filter((a) => matchScope(a, APP_SCOPE.PENDING)).length,
          },
          {
            id: APP_SCOPE.STOPPED,
            label: "已停用",
            icon: <PauseCircleIcon aria-hidden="true" />,
            badge: all.filter((a) => matchScope(a, APP_SCOPE.STOPPED)).length,
          },
        ],
      },
      {
        id: "runtime",
        title: "运行档",
        items: [
          {
            id: APP_SCOPE.RUNTIME_DENO,
            label: "Deno",
            icon: <ServerIcon aria-hidden="true" />,
            badge: all.filter((a) => matchScope(a, APP_SCOPE.RUNTIME_DENO))
              .length,
          },
          {
            id: APP_SCOPE.RUNTIME_STATIC,
            label: "静态站点",
            icon: <GlobeIcon aria-hidden="true" />,
            badge: all.filter((a) => matchScope(a, APP_SCOPE.RUNTIME_STATIC))
              .length,
          },
        ],
      },
    ],
    [all]
  )

  const items = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return all.filter((item) => {
      if (!matchScope(item, scope)) return false
      if (!keyword) return true
      return (
        item.name.toLowerCase().includes(keyword) ||
        item.slug.toLowerCase().includes(keyword)
      )
    })
  }, [all, scope, query])

  const domain = data?.gateway.domain ?? ""
  const columns = useMemo(() => createColumns(domain), [domain])

  return (
    <section
      aria-label="应用列表"
      className="-m-4 flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <title>应用 · 个人工作台</title>
      <HeaderActions>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void reload()}
        >
          <RefreshCwIcon aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">刷新</span>
        </Button>
        <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
          <PlusIcon aria-hidden="true" />
          新建应用
        </Button>
      </HeaderActions>

      <WorkbenchNavigation
        title="应用"
        sections={navSections}
        activeItem={scope}
        onItemChange={(id) => setScope(id as AppScope)}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 p-4 pb-0">
        {data && !data.gateway.enabled && (
          <Alert variant="warning">
            <AlertTriangleIcon aria-hidden="true" />
            <AlertDescription>
              未配置 SUB_APP_DOMAIN 和
              WORKBENCH_ORIGIN，应用可以部署，但还不能通过子域访问。
            </AlertDescription>
          </Alert>
        )}

        {error ? (
          <RegionError message={error} onRetry={() => void reload()} />
        ) : (
          <RecordsGrid
            title={SCOPE_TITLE[scope]}
            icon={<BlocksIcon aria-hidden="true" />}
            records={items}
            columns={columns}
            loading={loading && !data}
            fillHeight
            toolbar={
              <div className="relative w-56">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索名称或子域名"
                  aria-label="搜索应用"
                  className="pl-8"
                />
              </div>
            }
            empty={
              all.length === 0 ? (
                <EmptyState
                  title="还没有应用"
                  icon={BlocksIcon}
                  action="新建应用"
                  onAction={() => setCreateOpen(true)}
                />
              ) : (
                <EmptyState
                  title="当前分类下没有匹配的应用"
                  icon={BlocksIcon}
                  action={
                    scope !== APP_SCOPE.ALL || query ? "查看全部应用" : undefined
                  }
                  onAction={() => {
                    setScope(APP_SCOPE.ALL)
                    setQuery("")
                  }}
                />
              )
            }
          />
        )}
      </div>

      <CreateAppDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        domain={domain}
        onCreated={(app) => {
          setCreateOpen(false)
          navigate(`/apps/${app.id}`)
        }}
      />
    </section>
  )
}
