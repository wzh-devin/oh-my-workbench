import { useEffect, useMemo, useState } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { AlertTriangleIcon, PlusIcon, RefreshCwIcon } from "lucide-react"

import { HeaderActions } from "@/components/app-shell/header-actions"
import { AppIcon } from "./app-icon"
import { AppNavigation } from "./app-navigation"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"

import { Alert, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"

import { subAppsApi } from "../api/subapps-api"
import { useMarket } from "../model/market"
import {
  APP_SCOPE,
  DEPLOYMENT_STATUS,
  type AppScope,
  SUB_APP_STATUS,
  type SubAppSummary,
  type AppMonitor,
  type SubAppList,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { AppsMonitor } from "./apps-monitor"
import { CreateAppDialog } from "./create-app-dialog"
import { DeploymentsView } from "./deployments-view"
import { RegionError } from "./region-error"
import { SystemMarket } from "./system-market"

const STATUS_FILTERS = [
  { id: APP_SCOPE.ALL, label: "全部" },
  { id: APP_SCOPE.RUNNING, label: "运行中" },
  { id: APP_SCOPE.ATTENTION, label: "需关注" },
  { id: APP_SCOPE.PENDING, label: "待部署" },
  { id: APP_SCOPE.STOPPED, label: "已停用" },
] as const

/** 按运行和发布状态过滤应用。 */
function matchScope(app: SubAppSummary, scope: AppScope): boolean {
  switch (scope) {
    case APP_SCOPE.RUNNING:
      return app.status === SUB_APP_STATUS.RUNNING
    case APP_SCOPE.ATTENTION:
      return (
        app.status === SUB_APP_STATUS.UNHEALTHY ||
        app.status === SUB_APP_STATUS.UNKNOWN ||
        app.status === SUB_APP_STATUS.FAILED ||
        app.lastDeployment?.status === DEPLOYMENT_STATUS.FAILED
      )
    case APP_SCOPE.PENDING:
      return app.pendingRelease > 0 || app.status === SUB_APP_STATUS.DRAFT
    case APP_SCOPE.STOPPED:
      return app.status === SUB_APP_STATUS.STOPPED
    default:
      return true
  }
}

/** 按路由展示应用目录、监控或市场，目录的两种视图共用筛选条件。 */
export function AppsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const scope =
    Object.values(APP_SCOPE).find((value) => value === params.get("view")) ??
    APP_SCOPE.ALL
  const monitoring = scope === APP_SCOPE.MONITOR
  const inMarket = scope === APP_SCOPE.MARKET
  const { data, error, loading, reload } = useResource<AppMonitor | SubAppList>(
    inMarket ? subAppsApi.list : subAppsApi.monitor,
    [inMarket]
  )
  // Poll the shared snapshot more frequently only while a build or deployment is active.
  const active = data?.items.some(
    (item) =>
      item.activeBuildPhase ||
      item.lastDeployment?.status === DEPLOYMENT_STATUS.RUNNING
  )
  useEffect(() => {
    if (inMarket || loading || error) return
    const timer = window.setInterval(
      () => {
        if (!document.hidden) void reload()
      },
      active ? 2000 : 60_000
    )
    return () => window.clearInterval(timer)
  }, [inMarket, active, loading, error, reload])
  const monitor = data && "hours" in data ? data : null
  const market = useMarket()
  const [catalogRevision, setCatalogRevision] = useState(0)
  const query = params.get("q") ?? ""
  /** 搜索使用替换历史，避免返回列表时逐字回退。 */
  function setQuery(value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set("q", value)
    else next.delete("q")
    setParams(next, { replace: true })
  }
  const [createOpen, setCreateOpen] = useState(false)

  const all = useMemo(() => data?.items ?? [], [data])

  const items = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return all.filter((item) => {
      if (!matchScope(item, scope)) return false
      if (!keyword) return true
      return (
        item.name.toLowerCase().includes(keyword) ||
        item.slug.toLowerCase().includes(keyword) ||
        item.url.toLowerCase().includes(keyword)
      )
    })
  }, [all, scope, query])

  const domain = data?.gateway.domain ?? ""

  /** 同步刷新部署列表与系统应用市场快照。 */
  async function reloadAll() {
    if (inMarket) setCatalogRevision((revision) => revision + 1)
    await Promise.all([reload(), market.reload()])
  }

  return (
    <section
      aria-label="应用列表"
      className="-m-4 flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <title>应用 · 个人工作台</title>
      <AppNavigation
        active={monitoring || inMarket ? scope : APP_SCOPE.ALL}
        section={{
          id: "shortcuts",
          title: "快速访问",
          items: all
            .filter(
              (app) =>
                app.liveRelease > 0 && app.status !== SUB_APP_STATUS.STOPPED
            )
            .map((app) => ({
              id: app.id,
              label: app.name,
              icon: <AppIcon app={app} />,
              href: "/apps/" + app.id,
            })),
        }}
      />
      <HeaderActions>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={loading}
          onClick={() => void reloadAll()}
        >
          <RefreshCwIcon aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">刷新</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant={inMarket ? "outline" : "default"}
          onClick={() => setCreateOpen(true)}
        >
          <PlusIcon aria-hidden="true" />
          新建应用
        </Button>
      </HeaderActions>
      {inMarket ? (
        <>
          {error && (
            <RegionError message={error} onRetry={() => void reload()} />
          )}
          <SystemMarket
            deployments={all}
            onReload={reload}
            catalogRevision={catalogRevision}
          />
        </>
      ) : monitoring ? (
        <div
          key={scope}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6"
        >
          <div className="flex flex-col gap-4">
            {error && (
              <RegionError message={error} onRetry={() => void reload()} />
            )}
            {(!error || data) && <AppsMonitor data={monitor} />}
          </div>
        </div>
      ) : (
        <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-col gap-3 px-3 pt-3 empty:hidden sm:px-4">
            {data && !data.gateway.enabled && (
              <Alert variant="warning">
                <AlertTriangleIcon aria-hidden="true" />
                <AlertDescription>
                  未配置 SUB_APP_DOMAIN 和
                  WORKBENCH_ORIGIN，仍可开发、构建和保存配置。
                </AlertDescription>
              </Alert>
            )}

            {error && (
              <RegionError message={error} onRetry={() => void reload()} />
            )}
          </div>
          {(!error || data) && (
            <DeploymentsView
              monitor={monitor}
              filters={
                <SegmentedSwitch<AppScope>
                  aria-label="按部署状态筛选"
                  value={scope}
                  className="max-w-full flex-wrap"
                  onValueChange={(id) => {
                    if (!id) return
                    const next = new URLSearchParams(params)
                    if (id === APP_SCOPE.ALL) next.delete("view")
                    else next.set("view", id)
                    setParams(next)
                  }}
                >
                  {STATUS_FILTERS.map(({ id, label }) => (
                    <SegmentedSwitchItem key={id} value={id}>
                      {label}
                      {data && (
                        <span className="text-muted-foreground tabular-nums">
                          {all.filter((app) => matchScope(app, id)).length}
                        </span>
                      )}
                    </SegmentedSwitchItem>
                  ))}
                </SegmentedSwitch>
              }
              items={items}
              totalCount={all.length}
              domain={domain}
              loading={loading && !data}
              query={query}
              onQueryChange={setQuery}
              hasFilterReset={scope !== APP_SCOPE.ALL || query.length > 0}
              onResetFilter={() => {
                setParams({})
              }}
              onCreateOpen={() => setCreateOpen(true)}
              onReload={reloadAll}
            />
          )}
        </div>
      )}

      <CreateAppDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        domain={domain}
        builderApps={data?.gateway.builderApps ?? []}
        onCreated={(app, container) => {
          setCreateOpen(false)
          if (container) navigate(`/apps/${app.id}`)
          else if (app.project) navigate(`/apps/${app.id}/development`)
          else navigate(`/apps/${app.id}`, { state: { upload: true } })
        }}
      />
    </section>
  )
}
