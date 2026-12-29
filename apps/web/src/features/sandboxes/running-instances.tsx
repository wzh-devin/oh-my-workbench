import { useState } from "react"
import {
  ClockIcon,
  CpuIcon,
  MemoryStickIcon,
  ScrollTextIcon,
  SquareIcon,
  ServerIcon,
} from "lucide-react"
import { Link } from "react-router"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { workspaceApi } from "@/features/agent/workspace/api/workspace-api"
import { AgentServiceDetails } from "@/features/agent/workspace/components/preview/agent-service-details"
import { RegionError } from "@/features/subapps/components/region-error"
import { useResource } from "@/features/subapps/model/use-resource"
import { formatDateTime } from "@/lib/format-date-time"
import { SandboxList } from "./sandbox-list"
import {
  type SandboxInstances,
  PURPOSE,
  type SandboxWorkspace,
} from "./sandbox-api"

/** Reuse the existing service log tail and process controls for the selected workspace. */
export function ServicesDialog({
  workspace,
  close,
}: {
  workspace: SandboxWorkspace
  close: () => void
}) {
  const [selected, setSelected] = useState("")
  const { data, error, reload } = useResource(
    (signal) => workspaceApi.listServices(workspace.id, signal),
    [workspace.id]
  )
  const active = data?.find((item) => item.jobId === selected)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="min-w-0 sm:max-w-3xl">
        <div
          className={
            active
              ? "flex h-[min(75dvh,40rem)] min-w-0 flex-col gap-4"
              : "flex max-h-[75dvh] min-w-0 flex-col gap-4"
          }
        >
          <DialogHeader>
            <DialogTitle className="truncate">
              常驻服务 · {workspace.name}
            </DialogTitle>
          </DialogHeader>
          {error && (
            <RegionError message={error} onRetry={() => void reload()} />
          )}
          {!data && !error && (
            <Skeleton
              role="status"
              aria-label="正在读取常驻服务"
              className="h-20"
            />
          )}
          {data &&
            (active ? (
              <AgentServiceDetails
                workspaceId={workspace.id}
                service={active}
                onChange={() => void reload()}
                onKilled={() => {
                  setSelected("")
                  void reload()
                }}
                onClose={() => setSelected("")}
              />
            ) : (
              <div className="grid min-h-0 min-w-0 gap-2 overflow-auto">
                {data.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    当前工作区还没有常驻服务。
                  </p>
                )}
                {data.map((item) => (
                  <Button
                    type="button"
                    key={item.jobId}
                    variant="outline"
                    className="min-w-0 justify-between"
                    onClick={() => setSelected(item.jobId)}
                  >
                    <span className="truncate">{item.serviceName}</span>查看日志
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  onClick={() => void reload()}
                >
                  刷新服务
                </Button>
              </div>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const purposeLabels = {
  [PURPOSE.WORKSPACE]: "工作区",
  [PURPOSE.BUILD]: "临时构建",
  [PURPOSE.APPLICATION]: "应用服务",
}
const series = {
  [PURPOSE.WORKSPACE]: "bg-violet-500 dark:bg-violet-400",
  [PURPOSE.BUILD]: "bg-amber-500 dark:bg-amber-400",
  [PURPOSE.APPLICATION]: "bg-teal-500 dark:bg-teal-400",
}

/** Keep the distribution scale stable while highlighting the selected purpose within search results. */
function InstanceSummary({
  instances,
  group,
}: {
  instances: SandboxInstances
  group: string
}) {
  const parts = Object.values(PURPOSE).map((purpose) => {
    const rows = instances.filter((row) => row.purpose === purpose)
    return {
      purpose,
      count: rows.length,
      cpu: rows.reduce((sum, row) => sum + row.cpuMilli, 0),
      memory: rows.reduce((sum, row) => sum + row.memoryMiB, 0),
    }
  })
  const selected = parts.find((item) => item.purpose === group)
  const metrics = [
    { key: "count", icon: ServerIcon, label: "运行实例", unit: "个", scale: 1 },
    {
      key: "cpu",
      icon: CpuIcon,
      label: "CPU 上限合计",
      unit: "核",
      scale: 1000,
    },
    {
      key: "memory",
      icon: MemoryStickIcon,
      label: "内存上限合计",
      unit: "MiB",
      scale: 1,
    },
  ] as const
  return (
    <Card>
      <CardContent className="grid min-w-0 gap-4">
        <div className="grid gap-6 @xl:grid-cols-3">
          {metrics.map(({ key, icon: Icon, label, unit, scale }) => {
            const total = parts.reduce((sum, item) => sum + item[key], 0)
            const values = parts
              .map(
                (item) =>
                  purposeLabels[item.purpose] +
                  " " +
                  item[key] / scale +
                  " " +
                  unit
              )
              .join("，")
            return (
              <div className="grid gap-2" key={key}>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Icon className="size-4" aria-hidden />
                  {label}
                </div>
                <span className="text-xl font-semibold tabular-nums">
                  {selected ? selected[key] / scale : total / scale}{" "}
                  {selected && (
                    <span className="text-sm font-normal text-muted-foreground">
                      / {total / scale}{" "}
                    </span>
                  )}
                  <span className="text-xs font-normal text-muted-foreground">
                    {unit}
                  </span>
                </span>
                <div
                  className="flex h-2 overflow-hidden rounded-full bg-muted"
                  role="img"
                  aria-label={values}
                  title={values}
                >
                  {total > 0 &&
                    parts.map((item) => (
                      <span
                        key={item.purpose}
                        className={
                          series[item.purpose] +
                          " transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                        }
                        style={{
                          opacity: !group || item.purpose === group ? 1 : 0.18,
                          width: (item[key] / total) * 100 + "%",
                        }}
                      />
                    ))}
                </div>
              </div>
            )
          })}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          {parts.map(({ purpose }) => (
            <span
              key={purpose}
              className={
                group === purpose
                  ? "flex items-center gap-1.5 font-medium text-foreground"
                  : "flex items-center gap-1.5"
              }
            >
              <span
                className={"size-2 rounded-full " + series[purpose]}
                aria-hidden
              />
              {purposeLabels[purpose]}
            </span>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

/** Display verified instance metadata without offering a second stop path for a live app or build. */
export function RunningInstances({
  instances,
  workspaces,
  stop,
  services,
}: {
  instances: SandboxInstances
  workspaces: SandboxWorkspace[]
  stop: (ws: SandboxWorkspace) => void
  services: (ws: SandboxWorkspace) => void
}) {
  const rows = instances.map((row) => ({
    ...row,
    ws:
      row.purpose === PURPOSE.WORKSPACE
        ? workspaces.find((item) => item.id === row.owner)
        : undefined,
  }))
  if (!instances.length)
    return (
      <>
        <InstanceSummary instances={instances} group="" />
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <span>当前没有运行中的实例。</span>
            <Button
              size="sm"
              nativeButton={false}
              render={<Link to="/sandboxes" />}
            >
              管理工作区沙箱
            </Button>
          </CardContent>
        </Card>
      </>
    )
  return (
    <SandboxList
      summary={(matches, group) => (
        <InstanceSummary instances={matches} group={group} />
      )}
      items={rows}
      groups={purposeLabels}
      groupOf={(row) => row.purpose}
      placeholder="搜索名称、镜像或容器 ID"
      searchText={(row) =>
        [row.ws?.name, row.owner, row.image, row.container].join(" ")
      }
    >
      {(row) => {
        const ws = row.ws
        const app = row.purpose === PURPOSE.APPLICATION
        return (
          <Card key={row.container}>
            <CardContent className="flex min-w-0 flex-wrap items-center justify-between gap-4">
              <div className="grid min-w-0 flex-1 basis-64 gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="truncate font-medium"
                    title={ws?.name ?? row.owner}
                  >
                    {ws?.name ?? row.owner}
                  </span>
                  <Badge variant="success-light">
                    {purposeLabels[row.purpose]}
                  </Badge>
                  <code
                    className="text-xs text-muted-foreground"
                    title={row.container}
                  >
                    {row.container.slice(0, 12)}
                  </code>
                </div>
                <code className="truncate text-xs" title={row.image}>
                  {row.image}
                </code>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                  <span className="flex items-center gap-1">
                    <CpuIcon className="size-4" aria-hidden />
                    {row.cpuMilli / 1000} 核
                  </span>
                  <span className="flex items-center gap-1">
                    <MemoryStickIcon className="size-4" aria-hidden />
                    {row.memoryMiB} MiB
                  </span>
                  <span>
                    {row.offline ? "离线" : app ? "应用私网" : "节点网络"}
                  </span>
                  <span className="flex items-center gap-1">
                    <ClockIcon className="size-4" aria-hidden />
                    {formatDateTime(row.started)} 启动
                  </span>
                </div>
              </div>
              {app ? (
                <Button
                  nativeButton={false}
                  size="sm"
                  variant="outline"
                  render={<Link to={`/apps/${row.owner}`} />}
                >
                  管理应用
                </Button>
              ) : ws?.active === row.container && ws ? (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => services(ws)}
                  >
                    <ScrollTextIcon aria-hidden />
                    服务日志
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => stop(ws)}
                  >
                    <SquareIcon aria-hidden />
                    停止
                  </Button>
                </div>
              ) : row.purpose === PURPOSE.BUILD ? (
                <span className="text-xs text-muted-foreground">
                  任务结束后自动回收
                </span>
              ) : null}
            </CardContent>
          </Card>
        )
      }}
    </SandboxList>
  )
}
