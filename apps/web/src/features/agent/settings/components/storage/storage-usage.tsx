import { lazy, Suspense, useEffect, useState } from "react"
import { HardDriveIcon, RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"
import { formatSize } from "@/features/workbench/model/model"
import type { StorageStatistics } from "../../api/settings-client"
import { useAgentSettings } from "../../model/settings-state"

const StorageComposition = lazy(() => import("./storage-composition"))
const categoryColors = [
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-1)",
]

/** 每次进入读取统计，离页取消请求；重试只在失败或空结果时出现。 */
export function StorageUsage() {
  const { client } = useAgentSettings()
  const [attempt, setAttempt] = useState(0)
  const [{ statistics, error, pending }, setResult] = useState<{
    statistics: StorageStatistics | null
    error: string
    pending: boolean
  }>({ statistics: null, error: "", pending: true })
  const used =
    statistics?.categories.reduce((sum, category) => sum + category.bytes, 0) ??
    0
  useEffect(() => {
    const controller = new AbortController()
    client.storage(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted)
          setResult({
            statistics: data.categories.length ? data : null,
            error: "",
            pending: false,
          })
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            statistics: null,
            error:
              error instanceof Error ? error.message : "统计失败，请重试。",
            pending: false,
          })
      }
    )
    return () => controller.abort()
  }, [client, attempt])
  const retryButton = (
    <Button
      type="button"
      size="sm"
      disabled={pending}
      onClick={() => {
        setResult({ statistics: null, error: "", pending: true })
        setAttempt((current) => current + 1)
      }}
    >
      <RefreshCwIcon aria-hidden="true" />
      重试
    </Button>
  )

  return (
    <div className="flex flex-col gap-4" aria-busy={pending}>
      {!statistics ? (
        <Card size="sm">
          <CardContent>
            {pending ? (
              <div
                role="status"
                aria-label="正在读取存储统计"
                className="flex flex-col gap-4"
              >
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-3 w-full" />
                <div className="flex flex-wrap items-center gap-6">
                  <Skeleton className="mx-auto aspect-square w-full max-w-56 rounded-full" />
                  <div className="flex min-w-0 flex-1 basis-64 flex-col gap-4">
                    {[0, 1, 2, 3].map((entry) => (
                      <Skeleton key={entry} className="h-8 w-full" />
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia>
                    <HardDriveIcon
                      aria-hidden="true"
                      className="size-6 text-muted-foreground"
                    />
                  </EmptyMedia>
                  <EmptyTitle>{error ? "统计失败" : "暂无统计"}</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  {error && (
                    <p role="alert" className="text-sm">
                      {error}
                    </p>
                  )}
                  {retryButton}
                </EmptyContent>
              </Empty>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card size="sm">
            <CardContent>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <h2 className="text-sm font-medium">已用空间</h2>
                  <p className="text-sm tabular-nums">
                    {formatSize(used)} / 空间配额 {formatSize(statistics.quota)}
                  </p>
                </div>
                <Progress
                  value={Math.min(
                    100,
                    statistics.quota > 0 ? (used / statistics.quota) * 100 : 0
                  )}
                  aria-label="空间配额使用比例"
                />
                <p className="text-xs text-muted-foreground">
                  统计时间：{formatDateTime(statistics.measuredAt)}
                </p>
                {error && (
                  <div className="flex flex-wrap items-center gap-2">
                    <p role="alert" className="text-sm">
                      {error}
                    </p>
                    {retryButton}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
          <section aria-label="分类占用" className="flex flex-col gap-3">
            <h2 className="text-sm font-medium">分类占用</h2>
            <Card size="sm">
              <CardContent>
                <div className="flex flex-wrap items-center gap-6">
                  <Suspense
                    fallback={
                      <Skeleton className="mx-auto aspect-square w-full max-w-56 rounded-full" />
                    }
                  >
                    <StorageComposition
                      categories={statistics.categories}
                      colors={categoryColors}
                    />
                  </Suspense>
                  <div className="flex min-w-0 flex-1 basis-64 flex-col gap-4">
                    {statistics.categories.map((category, index) => (
                      <div key={category.name} className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-sm">
                            <span
                              aria-hidden="true"
                              className="size-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor:
                                  categoryColors[index % categoryColors.length],
                              }}
                            />
                            {category.name}
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatSize(category.bytes)}
                            {" · "}
                            {used
                              ? ((category.bytes / used) * 100).toFixed(1)
                              : 0}
                            %
                          </span>
                        </div>
                        <Progress
                          value={used > 0 ? (category.bytes / used) * 100 : 0}
                          aria-label={`${category.name}占已用空间比例`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  )
}
