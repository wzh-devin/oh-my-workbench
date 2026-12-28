import { useCallback, useEffect, useState } from "react"
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from "react-router"
import { toast } from "sonner"
import {
  CheckIcon,
  ChevronsUpDownIcon,
  CodeXmlIcon,
  ExternalLinkIcon,
  HistoryIcon,
  PackageIcon,
  LayoutDashboardIcon,
  TerminalIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  RocketIcon,
  Trash2Icon,
} from "lucide-react"

import { HeaderActions } from "@/components/app-shell/header-actions"
import { AppNavigation } from "./app-navigation"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import {
  UninstallAppDialog,
  type UninstallTarget,
} from "./uninstall-app-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import { Skeleton } from "@/components/ui/skeleton"

import { subAppsApi } from "../api/subapps-api"
import { SUB_APP_STATUS, VERSION_TAB, type SubAppDetail } from "../model/types"
import { useResource } from "../model/use-resource"
import { useMarket } from "../model/market"
import { IconTile } from "@/components/reui/icon-tile"
import { AppIcon } from "./app-icon"
import { DeploySourceDialog } from "./deploy-source-dialog"
import { RegionError } from "./region-error"
import { AppStatusBadge } from "./status-badges"

/** 子页面共享的应用上下文。 */
export type AppOutletContext = {
  app: SubAppDetail
  reload: () => Promise<void>
  /** 打开上传部署包入口。 */
  pickRelease: () => void
  versionTab: (typeof VERSION_TAB)[keyof typeof VERSION_TAB]
}

/** 读取应用详情布局提供的上下文。 */
export function useAppContext() {
  return useOutletContext<AppOutletContext>()
}

/** 打开切换器时读取应用清单，切换后保留日志或发布视图，丢弃特定版本参数。 */
function AppChoices({
  current,
  suffix,
  onSelect,
}: {
  current: string
  suffix: string
  onSelect: () => void
}) {
  const { data, loading, error, reload } = useResource(subAppsApi.list, [])
  const [query, setQuery] = useState("")
  const keyword = query.trim().toLowerCase()
  const apps = data?.items.filter((app) =>
    [app.slug, app.name].some((value) => value.toLowerCase().includes(keyword))
  )
  return (
    <>
      <Input
        type="search"
        aria-label="切换应用"
        placeholder="搜索应用或子域名"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {loading && (
        <Skeleton
          role="status"
          aria-label="正在加载应用列表"
          className="h-12"
        />
      )}
      {error && <RegionError message={error} onRetry={() => void reload()} />}
      <div className="flex min-h-0 flex-col overflow-y-auto">
        {apps?.map((app) => (
          <Link
            key={app.id}
            to={"/apps/" + app.id + suffix}
            onClick={onSelect}
            aria-current={current === app.id ? "page" : undefined}
            className="group/choice flex items-center gap-2 rounded-lg p-2 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-current:font-medium"
          >
            <IconTile size="sm" variant="outline" aria-hidden="true">
              <AppIcon app={app} />
            </IconTile>
            <span className="min-w-0 flex-1 truncate group-hover/choice:underline">
              {app.name}
            </span>
            {current === app.id && (
              <CheckIcon aria-hidden="true" className="size-4 shrink-0" />
            )}
            <AppStatusBadge status={app.status} />
          </Link>
        ))}
        {apps?.length === 0 && (
          <div
            role="status"
            className="flex items-center justify-between text-sm"
          >
            没有匹配的应用
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setQuery("")}
            >
              清空搜索
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

/** 应用导航保留当前任务，运行控制复用工作台顶栏。 */
export function AppDetailLayout() {
  const { refreshMarket } = useMarket()
  const { appId = "" } = useParams()
  const navigate = useNavigate()
  const { pathname, state } = useLocation()

  const {
    data: app,
    error,
    loading,
    reload,
  } = useResource((signal) => subAppsApi.get(appId, signal), [appId])

  const [switching, setSwitching] = useState(false)
  const [deployOpen, setDeployOpen] = useState(state?.upload === true)
  // Consume the creation intent once so returning from configuration does not reopen the dialog.
  useEffect(() => {
    if (state?.upload === true)
      navigate(pathname, { replace: true, state: null })
  }, [state, pathname, navigate])
  const [toggling, setToggling] = useState(false)
  const [uninstall, setUninstall] = useState<UninstallTarget | null>(null)

  const base = `/apps/${appId}`
  const rest = pathname.slice(base.length).replace(/^\//, "")
  const tab = rest.split("/")[0] ?? ""

  /** 目录应用使用已安装制品，手动应用直接上传。 */
  const pickRelease = useCallback(() => {
    if (app?.catalogReleaseId)
      navigate(base + "/configure/" + app.catalogReleaseId)
    else setDeployOpen(true)
  }, [app, base, navigate])

  /** 同步应用状态与导航信息。 */
  const toggleStopped = async () => {
    if (!app) return
    setToggling(true)
    try {
      await subAppsApi.setStopped(appId, app.status !== SUB_APP_STATUS.STOPPED)
      await reload()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "操作失败")
    } finally {
      await refreshMarket()
      setToggling(false)
    }
  }

  const deployed = !!app && app.liveRelease > 0
  const overview = tab === ""
  const needsAttention =
    app?.status === SUB_APP_STATUS.UNHEALTHY ||
    app?.status === SUB_APP_STATUS.UNKNOWN
  // 导航和内容共用同一个解析结果，兼容已有部署、日志和配置版本链接。
  const [params] = useSearchParams()
  const versionTab =
    Object.values(VERSION_TAB).find((value) => value === params.get("tab")) ??
    (app?.lastDeployment || deployed
      ? VERSION_TAB.HISTORY
      : VERSION_TAB.RELEASES)
  // 运行操作始终针对当前应用，发布时不显示可能改变配置基线的入口。
  const accessAction = (
    <>
      {deployed && app.status === SUB_APP_STATUS.STOPPED && (
        <Button
          type="button"
          size="sm"
          variant={
            tab === "versions" && versionTab === VERSION_TAB.RELEASES
              ? "outline"
              : "default"
          }
          disabled={toggling}
          onClick={() => void toggleStopped()}
        >
          <PlayIcon aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">
            {toggling ? "启动中…" : "启动服务"}
          </span>
        </Button>
      )}
      {app?.url && deployed && app.status !== SUB_APP_STATUS.STOPPED && (
        <Button
          size="sm"
          variant={
            overview ? (needsAttention ? "outline" : "default") : "ghost"
          }
          render={
            <a href={app.url} target="_blank" rel="noopener noreferrer" />
          }
          nativeButton={false}
        >
          <ExternalLinkIcon aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">
            {overview && app.status === SUB_APP_STATUS.SLEEPING
              ? "唤醒并打开"
              : "打开应用"}
          </span>
        </Button>
      )}
      {overview && deployed && needsAttention && (
        <Button
          size="sm"
          nativeButton={false}
          render={<Link to={base + "/events"} />}
        >
          <TerminalIcon aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">查看运行日志</span>
        </Button>
      )}
    </>
  )
  const context: AppOutletContext | null = app
    ? { app, reload, pickRelease, versionTab }
    : null

  const editable = !!app && !app.catalogReleaseId && !app.system
  const showWorkspace = editable && !app.buildSource
  const links = [
    {
      id: "overview",
      label: "服务概览",
      icon: <LayoutDashboardIcon aria-hidden="true" />,
      href: base,
    },
    {
      id: "events",
      label: "运行日志",
      icon: <TerminalIcon aria-hidden="true" />,
      href: base + "/events",
    },
    ...(showWorkspace
      ? [
          {
            id: "development",
            label: "开发构建",
            icon: <CodeXmlIcon aria-hidden="true" />,
            href: base + "/development",
          },
        ]
      : []),
    {
      id: VERSION_TAB.RELEASES,
      label: "版本发布",
      icon: <PackageIcon aria-hidden="true" />,
      href: base + "/versions?tab=" + VERSION_TAB.RELEASES,
    },
    {
      id: VERSION_TAB.HISTORY,
      label: "部署记录",
      icon: <HistoryIcon aria-hidden="true" />,
      href: base + "/versions?tab=" + VERSION_TAB.HISTORY,
    },
  ]
  // 保留历史配置的直达链接，侧栏归到部署记录。
  const versionNav =
    versionTab === VERSION_TAB.CONFIGS ? VERSION_TAB.HISTORY : versionTab
  const activeNavId =
    tab === "versions"
      ? versionNav
      : tab === "configure"
        ? VERSION_TAB.RELEASES
        : tab || "overview"
  const suffix =
    tab === "versions"
      ? "/versions?tab=" + versionTab
      : tab === "events"
        ? "/events"
        : ""
  return (
    <div className="-m-4 flex min-h-0 min-w-0 flex-1 flex-col">
      {app && <title>{app.name + " · 应用"}</title>}
      <AppNavigation
        active={activeNavId}
        section={{
          id: "service",
          title: "应用管理",
          items: links,
        }}
      />
      <HeaderActions>
        {app && (
          <Popover open={switching} onOpenChange={setSwitching}>
            <PopoverTrigger
              type="button"
              aria-label={"切换应用，当前为" + app.name}
              render={<Button variant="ghost" size="sm" />}
            >
              <AppIcon app={app} />
              <span
                className="max-w-16 truncate text-sm font-medium sm:max-w-36"
                title={app.name}
              >
                {app.name}
              </span>
              <ChevronsUpDownIcon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-[min(26rem,var(--available-height))] max-w-[calc(100vw-2rem)]"
            >
              <AppChoices
                current={app.id}
                suffix={suffix}
                onSelect={() => setSwitching(false)}
              />
            </PopoverContent>
          </Popover>
        )}
        {app && tab !== "configure" && (
          <>
            {accessAction}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="更多操作"
                  />
                }
              >
                <MoreHorizontalIcon aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={pickRelease}>
                  <RocketIcon aria-hidden="true" />
                  {app.catalogReleaseId ? "配置部署" : "上传部署包"}
                </DropdownMenuItem>
                {deployed && (
                  <DropdownMenuItem
                    disabled={toggling}
                    onClick={() => void toggleStopped()}
                  >
                    {app.status === SUB_APP_STATUS.STOPPED ? (
                      <PlayIcon aria-hidden="true" />
                    ) : (
                      <PauseIcon aria-hidden="true" />
                    )}
                    {app.status === SUB_APP_STATUS.STOPPED ? "启用" : "停用"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setUninstall(app)}
                >
                  <Trash2Icon aria-hidden="true" />
                  卸载应用
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </HeaderActions>

      <div
        key={appId + activeNavId + tab}
        className="mx-auto min-h-0 w-full max-w-7xl flex-1 overflow-y-auto p-4 sm:p-6"
      >
        {error && <RegionError message={error} onRetry={() => void reload()} />}
        {loading && !app ? (
          <div
            role="status"
            aria-label="正在加载应用"
            className="flex flex-col gap-4"
          >
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : (
          context && <Outlet context={context} />
        )}
      </div>

      {app && deployOpen && (
        <DeploySourceDialog
          appId={app.id}
          nextVersion={app.nextReleaseVersion}
          onUploaded={reload}
          open={deployOpen}
          onOpenChange={setDeployOpen}
        />
      )}

      <UninstallAppDialog
        app={uninstall}
        onClose={() => setUninstall(null)}
        onSettled={(removed) => {
          if (removed) navigate("/apps", { replace: true })
          else return reload()
        }}
      />
    </div>
  )
}
