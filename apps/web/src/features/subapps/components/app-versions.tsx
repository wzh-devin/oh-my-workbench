import { useMemo, useState } from "react"
import { toast } from "sonner"
import { useNavigate } from "react-router"
import { PackageIcon, SlidersHorizontalIcon, UploadIcon } from "lucide-react"

import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"

import { subAppsApi } from "../api/subapps-api"
import {
  DEPLOYMENT_STATUS_META,
  manifestLabel,
  formatBytes,
  formatRelative,
} from "../model/format"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from "@/components/ui/alert-dialog"
import { useMarket } from "../model/market"
import {
  DEPLOYMENT_STATUS,
  type Deployment,
  type SubAppConfig,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { RegionError } from "./region-error"

/** 计算相邻配置版本的环境变量差异。 */
function diffEnv(current: SubAppConfig, previous: SubAppConfig | null) {
  const prevMap = new Map((previous?.env ?? []).map((item) => [item.key, item]))
  return current.env.map((item) => {
    const old = prevMap.get(item.key)
    if (!previous) return { item, change: "same" as const }
    if (!old) return { item, change: "added" as const }
    if (
      old.stage !== item.stage ||
      old.secret !== item.secret ||
      (!item.secret && old.value !== item.value)
    ) {
      return { item, change: "changed" as const }
    }
    return { item, change: "same" as const }
  })
}

/** 管理制品、配置版本和部署回退，登记新包时保留线上版本。 */
export function AppVersions() {
  const { app, pickRelease, reload } = useAppContext()
  const { refreshMarket } = useMarket()
  const history = useResource(
    (signal) => subAppsApi.deployments(app.id, signal),
    [app.id, app.liveDeploymentId]
  )
  const [target, setTarget] = useState<Deployment | null>(null)
  const [busy, setBusy] = useState(false)
  /** 回退使用原部署绑定的制品、配置和授权。 */
  async function rollback() {
    if (!target) return
    setBusy(true)
    try {
      const result = await subAppsApi.publish(app.id, { rollbackOf: target.id })
      if (result.status === DEPLOYMENT_STATUS.LIVE)
        toast.success("已回退到部署 #" + target.number)
      else toast.error(result.error || "回退未完成")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "请检查部署记录")
    } finally {
      await Promise.all([reload(), history.reload(), refreshMarket()])
      setBusy(false)
    }
  }
  const navigate = useNavigate()

  const releases = useResource(
    (signal) => subAppsApi.releases(app.id, signal),
    [app.id, app.liveDeploymentId]
  )
  /** 仅读取平台预置的系统包，新版本需要另行确认授权和发布。 */
  async function importSystemBundle() {
    setBusy(true)
    try {
      const installed = await subAppsApi.prepareSystem(app.slug)
      await Promise.all([reload(), releases.reload(), refreshMarket()])
      toast.success(
        installed.releaseId === app.catalogReleaseId
          ? "已是最新制品"
          : "已登记新制品，请配置并发布"
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "登记失败，请重试")
    } finally {
      setBusy(false)
    }
  }
  const configs = useResource(
    (signal) => subAppsApi.configs(app.id, signal),
    [app.id, app.liveDeploymentId]
  )

  const [selectedConfigId, setSelectedConfigId] = useState<string>("")

  const activeConfig = useMemo(() => {
    const list = configs.data ?? []
    if (list.length === 0) return null
    return (
      list.find((c) => c.id === selectedConfigId) ??
      list.find((c) => c.live) ??
      list[0]
    )
  }, [configs.data, selectedConfigId])

  const previousConfig = useMemo(() => {
    const list = configs.data ?? []
    if (!activeConfig) return null
    const idx = list.findIndex((c) => c.id === activeConfig.id)
    return idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null
  }, [configs.data, activeConfig])

  const envRows = useMemo(
    () => (activeConfig ? diffEnv(activeConfig, previousConfig) : []),
    [activeConfig, previousConfig]
  )

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      <Card className="xl:col-span-7">
        <CardHeader>
          <div className="flex flex-col gap-0.5">
            <CardTitle>Release 版本</CardTitle>
            <CardDescription>
              查看已登记的制品，选择版本配置变量和授权。
            </CardDescription>
          </div>
          {app.system && (
            <CardAction>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void importSystemBundle()}
              >
                检查系统包
              </Button>
            </CardAction>
          )}
          {!app.catalogReleaseId && (
            <CardAction>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => pickRelease()}
              >
                <UploadIcon aria-hidden="true" />
                上传新版本
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          {releases.error ? (
            <RegionError
              message={releases.error}
              onRetry={() => void releases.reload()}
            />
          ) : releases.loading && !releases.data ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : releases.data?.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PackageIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>还没有 Release 版本</EmptyTitle>
                <EmptyDescription>
                  上传根目录包含 manifest.json 的制品。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button type="button" size="sm" onClick={() => pickRelease()}>
                  上传部署包
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <ul className="flex flex-col divide-y">
              {releases.data?.map((release) => {
                return (
                  <li
                    key={release.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-medium tabular-nums">
                          r{release.number}
                        </span>
                        <Badge variant="outline">
                          {manifestLabel(release.manifest)}
                        </Badge>
                        {release.live && (
                          <Badge variant="success-light">线上</Badge>
                        )}
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <UploadIcon aria-hidden="true" />
                          {app.catalogReleaseId ? "应用市场" : "手动上传"}
                        </span>
                      </div>
                      <span className="truncate font-mono text-xs text-muted-foreground tabular-nums">
                        {release.digest.slice(0, 12)} · {release.fileCount}{" "}
                        个文件 · {formatBytes(release.sizeBytes)} ·{" "}
                        {formatRelative(release.createdAt)}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant={release.live ? "ghost" : "outline"}
                      onClick={() =>
                        navigate(`/apps/${app.id}/configure/${release.id}`)
                      }
                    >
                      配置此版本
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="xl:col-span-5">
        <CardHeader>
          <div className="flex flex-col gap-0.5">
            <CardTitle>配置版本与对比</CardTitle>
            <CardDescription>
              每次修改环境变量、资源或权限都会生成新配置快照。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {configs.error ? (
            <RegionError
              message={configs.error}
              onRetry={() => void configs.reload()}
            />
          ) : configs.loading && !configs.data ? (
            <Skeleton className="h-40 w-full" />
          ) : !activeConfig ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SlidersHorizontalIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>尚未生成配置版本</EmptyTitle>
                <EmptyDescription>首次保存后生成配置 v1。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {configs.data?.map((config) => (
                  <Button
                    key={config.id}
                    type="button"
                    size="xs"
                    variant={
                      config.id === activeConfig.id ? "default" : "outline"
                    }
                    onClick={() => setSelectedConfigId(config.id)}
                  >
                    <span className="font-mono tabular-nums">
                      v{config.number}
                    </span>
                    {config.live && (
                      <Badge variant="success-light" size="xs">
                        线上
                      </Badge>
                    )}
                  </Button>
                ))}
              </div>

              <Separator />

              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {previousConfig
                    ? `对比 v${previousConfig.number} → v${activeConfig.number}`
                    : `初始配置 v${activeConfig.number}`}
                </span>
                <span className="tabular-nums">
                  {formatRelative(activeConfig.createdAt)}
                </span>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  环境变量与 Secret（{activeConfig.env.length}）
                </span>
                {envRows.length === 0 ? (
                  <p className="text-xs text-muted-foreground">无环境变量</p>
                ) : (
                  <ul className="flex flex-col divide-y border-y font-mono text-xs">
                    {envRows.map(({ item, change }) => (
                      <li
                        key={item.key}
                        className="flex items-center justify-between gap-2 py-2"
                      >
                        <span className="min-w-0 truncate">
                          {item.key}=
                          {item.secret ? "••••••••" : item.value || "(空)"}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {change === "added" && (
                            <Badge variant="success-light" size="xs">
                              新增
                            </Badge>
                          )}
                          {change === "changed" && (
                            <Badge variant="warning-light" size="xs">
                              变更
                            </Badge>
                          )}
                          {item.secret && (
                            <Badge variant="secondary" size="xs">
                              Secret
                            </Badge>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  基础设施与网络
                </span>
                <dl className="flex flex-col divide-y border-y text-xs">
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">资源规格</dt>
                    <dd className="font-mono tabular-nums">
                      {activeConfig.resources.memoryMiB
                        ? `${activeConfig.resources.memoryMiB} MiB`
                        : "默认内存"}
                      {" · "}
                      {activeConfig.resources.cpuMilli
                        ? `${activeConfig.resources.cpuMilli / 1000} 核`
                        : "默认 CPU"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">出口白名单</dt>
                    <dd className="font-mono">
                      {activeConfig.egress?.length
                        ? activeConfig.egress.join(", ")
                        : "无额外出口"}
                    </dd>
                  </div>
                </dl>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      <Card className="xl:col-span-12">
        <CardHeader>
          <CardTitle>部署记录</CardTitle>
          <CardAction>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void history.reload()}
            >
              刷新
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {history.error ? (
            <RegionError
              message={history.error}
              onRetry={() => void history.reload()}
            />
          ) : history.loading && !history.data ? (
            <Skeleton className="h-16 w-full" />
          ) : !history.data?.length ? (
            <p className="text-sm text-muted-foreground">
              尚未发布。选择制品并在检查配置时发布。
            </p>
          ) : (
            <ul className="divide-y">
              {history.data.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center gap-3 py-3 text-sm"
                >
                  <span>
                    #{row.number} · r{row.releaseNumber} · v{row.configNumber}
                  </span>
                  <Badge variant={DEPLOYMENT_STATUS_META[row.status].variant}>
                    {DEPLOYMENT_STATUS_META[row.status].label}
                  </Badge>
                  <span className="flex-1 text-xs text-muted-foreground">
                    {row.deployedBy} · {formatRelative(row.createdAt)}
                  </span>
                  {row.error && (
                    <span className="text-destructive">{row.error}</span>
                  )}
                  {row.status === DEPLOYMENT_STATUS.SUPERSEDED && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setTarget(row)}
                    >
                      回退到 #{row.number}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <AlertDialog
        open={!!target}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>回退到部署 #{target?.number}？</AlertDialogTitle>
            <AlertDialogDescription>
              将重新启用制品 r{target?.releaseNumber} 和配置 v
              {target?.configNumber}
              ，包括当时的密钥、网络、操作和跨应用调用授权。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void rollback()}>
              确认回退
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
