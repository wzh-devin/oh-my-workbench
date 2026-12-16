import { useCallback, useMemo, useState } from "react"
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router"
import { toast } from "sonner"
import {
  ActivityIcon,
  ArrowLeftIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  ListIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  RocketIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react"

import type { InnerNavSection } from "@/components/app-shell/data"
import { HeaderActions } from "@/components/app-shell/header-actions"
import { InnerPanel } from "@/components/app-shell/inner-panel"
import { InnerSidebarNav } from "@/components/app-shell/inner-sidebar-nav"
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useSidebar } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"

import { subAppsApi } from "../api/subapps-api"
import { RUNTIME_LABEL } from "../model/format"
import {
  SUB_APP_RUNTIME,
  SUB_APP_STATUS,
  type SubAppDetail,
} from "../model/types"
import { useResource } from "../model/use-resource"
import {
  DEPLOY_SOURCE_TAB,
  DeploySourceDialog,
  type DeploySourceTab,
} from "./deploy-source-dialog"
import { RegionError } from "./region-error"
import { AppStatusBadge } from "./status-badges"

/** 子页面共享的应用上下文。 */
export type AppOutletContext = {
  app: SubAppDetail
  reload: () => Promise<void>
  /** 打开上传部署包入口。 */
  pickRelease: () => void
  /** 打开新建部署弹窗，可指定默认来源页签。 */
  openDeployDialog: (tab?: DeploySourceTab) => void
}

/** 读取应用详情布局提供的上下文。 */
export function useAppContext() {
  return useOutletContext<AppOutletContext>()
}

/** 应用详情布局：复用平台二级侧栏做子页面导航，右侧全高展示当前子视图。 */
export function AppDetailLayout() {
  const { appId = "" } = useParams()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  const {
    data: app,
    error,
    loading,
    reload,
  } = useResource((signal) => subAppsApi.get(appId, signal), [appId])

  const [deployOpen, setDeployOpen] = useState(false)
  const [deployTab, setDeployTab] = useState<DeploySourceTab>(
    DEPLOY_SOURCE_TAB.UPLOAD
  )
  const [toggling, setToggling] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const base = `/apps/${appId}`
  const rest = pathname.slice(base.length).replace(/^\//, "")
  const tab = rest.split("/")[0] ?? ""

  const openDeployDialog = useCallback(
    (initial: DeploySourceTab = DEPLOY_SOURCE_TAB.UPLOAD) => {
      setDeployTab(initial)
      setDeployOpen(true)
    },
    []
  )

  const pickRelease = useCallback(
    () => openDeployDialog(DEPLOY_SOURCE_TAB.UPLOAD),
    [openDeployDialog]
  )

  const toggleStopped = async () => {
    if (!app) return
    setToggling(true)
    try {
      await subAppsApi.setStopped(appId, app.status !== SUB_APP_STATUS.STOPPED)
      await reload()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "操作失败")
    } finally {
      setToggling(false)
    }
  }

  const remove = async () => {
    try {
      await subAppsApi.remove(appId)
      toast.success("应用已删除")
      navigate("/apps")
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "删除失败")
    }
  }

  const deployed = !!app && app.liveRelease > 0
  const context: AppOutletContext | null = app
    ? { app, reload, pickRelease, openDeployDialog }
    : null

  const navSections = useMemo<InnerNavSection[]>(() => {
    const monitorItems = [
      {
        id: "overview",
        label: "概览",
        icon: <LayoutDashboardIcon aria-hidden="true" />,
        href: base,
      },
      {
        id: "events",
        label: "事件",
        icon: <ListIcon aria-hidden="true" />,
        href: `${base}/events`,
      },
      ...(app?.runtime === SUB_APP_RUNTIME.DENO
        ? [
            {
              id: "logs",
              label: "日志",
              icon: <TerminalIcon aria-hidden="true" />,
              href: `${base}/logs`,
            },
          ]
        : []),
    ]
    const deliveryItems = [
      {
        id: "deployments",
        label: "部署记录",
        icon: <ActivityIcon aria-hidden="true" />,
        href: `${base}/deployments`,
      },
      {
        id: "versions",
        label: "版本控制",
        icon: <HistoryIcon aria-hidden="true" />,
        href: `${base}/versions`,
      },
      {
        id: "cicd",
        label: "CI/CD 流水线",
        icon: <GitBranchIcon aria-hidden="true" />,
        href: `${base}/cicd`,
      },
    ]
    return [
      { id: "monitor", title: "运行监控", items: monitorItems },
      { id: "delivery", title: "交付与版本", items: deliveryItems },
    ]
  }, [base, app?.runtime])

  const activeNavId =
    tab === "deployments" || tab === "deploy"
      ? "deployments"
      : tab === "versions"
        ? "versions"
        : tab === "cicd"
          ? "cicd"
          : tab === "events"
            ? "events"
            : tab === "logs"
              ? "logs"
              : "overview"

  return (
    <div className="-m-4 flex min-h-0 min-w-0 flex-1 flex-col">
      {app && <title>{`${app.name} · 应用`}</title>}

      <InnerPanel>
        <div className="flex shrink-0 flex-col gap-2 border-b border-border p-3">
          <Link
            to="/apps"
            onClick={() => {
              if (isMobile) setOpenMobile(false)
            }}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
            返回全部应用
          </Link>
          {app ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-foreground">
                  {app.name}
                </h2>
                <AppStatusBadge status={app.status} />
              </div>
              <p className="truncate text-xs text-muted-foreground tabular-nums">
                {[
                  app.runtime ? RUNTIME_LABEL[app.runtime] : null,
                  deployed
                    ? `线上 r${app.liveRelease} · v${app.liveConfig}`
                    : "尚未部署",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3.5 w-36" />
            </div>
          )}
        </div>
        <div className="max-h-full min-h-0 grow">
          <ScrollArea className="scroll-fade-y h-full grow">
            <InnerSidebarNav
              sections={navSections}
              activeItem={activeNavId}
              onItemChange={() => {
                if (isMobile) setOpenMobile(false)
              }}
            />
          </ScrollArea>
        </div>
      </InnerPanel>

      {app && (
        <HeaderActions>
          {app.url && deployed && (
            <Button
              size="sm"
              variant="ghost"
              render={
                <a href={app.url} target="_blank" rel="noopener noreferrer" />
              }
              nativeButton={false}
            >
              <ExternalLinkIcon aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">打开应用</span>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            onClick={() => openDeployDialog(DEPLOY_SOURCE_TAB.GITHUB)}
          >
            <RocketIcon aria-hidden="true" />
            新建部署
          </Button>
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
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2Icon aria-hidden="true" />
                删除应用
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </HeaderActions>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable]">
        {error && !app ? (
          <RegionError message={error} onRetry={() => void reload()} />
        ) : !app || (loading && !app) ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : (
          context && <Outlet context={context} />
        )}
      </div>

      {app && (
        <DeploySourceDialog
          appId={app.id}
          open={deployOpen}
          initialTab={deployTab}
          onOpenChange={setDeployOpen}
        />
      )}

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除「{app?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              应用的
              release、配置版本、部署记录和事件都会删除，子域名随即失效，无法恢复。
              {app?.runtime === SUB_APP_RUNTIME.DENO &&
                " 容器和托管 SQLite 数据一并删除；自有 Postgres 中的数据不受影响。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void remove()}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
