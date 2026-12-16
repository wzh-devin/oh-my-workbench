import { useMemo, useState } from "react"
import { useNavigate } from "react-router"
import {
  GitBranchIcon,
  PackageIcon,
  SlidersHorizontalIcon,
  UploadIcon,
} from "lucide-react"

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
  manifestLabel,
  STORAGE_LABEL,
  formatBytes,
  formatRelative,
} from "../model/format"
import { STORAGE_KIND, type SubAppConfig } from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { DEPLOY_SOURCE_TAB } from "./deploy-source-dialog"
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

/** 版本控制页：统一管理 Release 产物版本与配置版本对比。 */
export function AppVersions() {
  const { app, openDeployDialog } = useAppContext()
  const navigate = useNavigate()

  const releases = useResource(
    (signal) => subAppsApi.releases(app.id, signal),
    [app.id, app.liveDeploymentId]
  )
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
              所有已上传或通过流水线构建的不可变版本包，可随时切换部署。
            </CardDescription>
          </div>
          <CardAction>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => openDeployDialog(DEPLOY_SOURCE_TAB.UPLOAD)}
            >
              <UploadIcon aria-hidden="true" />
              上传新版本
            </Button>
          </CardAction>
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
                  上传包含 manifest.json 的部署包，或关联 GitHub 仓库构建。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openDeployDialog(DEPLOY_SOURCE_TAB.UPLOAD)}
                >
                  上传部署包
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <ul className="flex flex-col divide-y">
              {releases.data?.map((release) => {
                const isGit = release.source.toLowerCase().includes("git")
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
                          {isGit ? (
                            <GitBranchIcon
                              className="size-3"
                              aria-hidden="true"
                            />
                          ) : (
                            <UploadIcon className="size-3" aria-hidden="true" />
                          )}
                          {isGit ? "Git 构建" : "手动上传"}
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
                        navigate(`/apps/${app.id}/deploy/${release.id}`)
                      }
                    >
                      {release.manifest.components
                        ? "查看组件"
                        : release.live
                          ? "改配置重新部署"
                          : "部署此版本"}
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
                <EmptyDescription>
                  首次完成部署向导后自动生成配置 v1。
                </EmptyDescription>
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
                    <dt className="text-muted-foreground">存储方式</dt>
                    <dd>
                      {activeConfig.storage.kind === STORAGE_KIND.NONE
                        ? "无状态存储"
                        : STORAGE_LABEL[activeConfig.storage.kind]}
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
    </div>
  )
}
