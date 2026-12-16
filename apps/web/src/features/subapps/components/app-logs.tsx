import { MoonIcon, RefreshCwIcon, TerminalIcon } from "lucide-react"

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
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"

import { subAppsApi } from "../api/subapps-api"
import { stripAnsi } from "../model/cicd-store"
import { INSTANCE_STATE } from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { RegionError } from "./region-error"

const TIME_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})

/** 日志：后端应用当前容器最近的输出，配置里的 secret 已被遮盖。 */
export function AppLogs() {
  const { app } = useAppContext()
  const { data, error, loading, reload } = useResource(
    (signal) => subAppsApi.logs(app.id, signal),
    [app.id, app.liveDeploymentId]
  )
  const running = data?.state === INSTANCE_STATE.RUNNING

  return (
    <Card>
      <CardHeader>
        <CardTitle>日志</CardTitle>
        <CardDescription>
          {running && data?.startedAt
            ? `当前容器启动于 ${formatDateTime(data.startedAt)}，显示最近 ${data.lines.length} 行`
            : "当前容器的标准输出与错误输出"}
        </CardDescription>
        <CardAction>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void reload()}
          >
            <RefreshCwIcon aria-hidden="true" />
            刷新
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {error && !data ? (
          <RegionError message={error} onRetry={() => void reload()} />
        ) : !data ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-5 w-full" />
            ))}
          </div>
        ) : data.state === INSTANCE_STATE.SLEEPING ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MoonIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>应用正在休眠</EmptyTitle>
              <EmptyDescription>
                空闲后容器已停止，下次访问时自动启动，启动后这里会显示新的日志。
              </EmptyDescription>
            </EmptyHeader>
            {app.url && (
              <EmptyContent>
                <Button
                  nativeButton={false}
                  render={<a href={app.url} target="_blank" rel="noreferrer" />}
                >
                  打开应用
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : data.lines.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TerminalIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>还没有输出</EmptyTitle>
              <EmptyDescription>
                应用通过 console.log 或 console.error 写出的内容会显示在这里。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                variant="outline"
                onClick={() => void reload()}
              >
                刷新
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <ol
            aria-label="容器日志"
            className="flex max-h-[32rem] flex-col overflow-auto rounded-md border bg-muted/40 py-2 font-mono text-xs"
          >
            {data.lines.map((line, index) => (
              <li
                key={index}
                className="grid grid-cols-[auto_1fr] gap-3 px-3 py-0.5"
              >
                <time
                  dateTime={line.time}
                  className="text-muted-foreground tabular-nums"
                >
                  {TIME_FORMAT.format(new Date(line.time))}
                </time>
                <span className="break-all whitespace-pre-wrap">
                  {line.stream === "stderr" && (
                    <Badge variant="secondary" className="me-2">
                      stderr
                    </Badge>
                  )}
                  {stripAnsi(line.text)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
