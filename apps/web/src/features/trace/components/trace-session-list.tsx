import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router"
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  MessagesSquareIcon,
} from "lucide-react"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"
import { traceApi } from "../api/trace-api"
import type { TraceSessionSummary } from "../types/trace"
import { formatCost, formatTokenCount } from "../utils/trace-helpers"

interface TraceSessionListProps {
  query: string
  onClearQuery: () => void
}

/** 会话视图（同 Langfuse Sessions）：每个会话跨多次执行汇总用量、成本、错误与反馈。 */
export function TraceSessionList({
  query,
  onClearQuery,
}: TraceSessionListProps) {
  const navigate = useNavigate()
  const [items, setItems] = useState<TraceSessionSummary[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const list = await traceApi.listSessions(
          { q: query.trim() || undefined, limit: 40 },
          signal
        )
        setItems(list.items)
        setTotal(list.total)
      } catch (err: unknown) {
        if (signal?.aborted) return
        setError(err instanceof Error ? err.message : "加载会话失败")
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [query]
  )

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void load(controller.signal), 120)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [load])

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircleIcon aria-hidden="true" />
        <AlertDescription>{error}</AlertDescription>
        <AlertAction>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void load()}
          >
            重试
          </Button>
        </AlertAction>
      </Alert>
    )
  }
  if (loading && items.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
        <MessagesSquareIcon
          className="size-6 text-muted-foreground"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-foreground">暂无匹配的会话</p>
        {query.trim() ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onClearQuery}
          >
            清除搜索
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => navigate("/agent")}
          >
            前往发起对话
          </Button>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground tabular-nums">
        共 {total} 个会话
      </span>
      <div className="divide-y divide-border">
        {items.map((item) => (
          <button
            key={item.sessionId}
            type="button"
            onClick={() => navigate(`/traces/sessions/${item.sessionId}`)}
            className="flex w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-muted/40"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium text-foreground">
                  {item.title || `会话 #${item.sessionId}`}
                </span>
                {item.failedRuns > 0 && (
                  <Badge variant="destructive-light">
                    失败 ×{item.failedRuns}
                  </Badge>
                )}
                {item.errorCount > 0 && (
                  <Badge variant="destructive-light">
                    错误 ×{item.errorCount}
                  </Badge>
                )}
                {item.warningCount > 0 && (
                  <Badge variant="warning-light">
                    告警 ×{item.warningCount}
                  </Badge>
                )}
                {item.feedbackPositive > 0 && (
                  <Badge variant="success-light">
                    有帮助 ×{item.feedbackPositive}
                  </Badge>
                )}
                {item.feedbackNegative > 0 && (
                  <Badge variant="destructive-light">
                    没帮助 ×{item.feedbackNegative}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                <span>{item.runCount} 次执行</span>
                <span>
                  · In {formatTokenCount(item.inputTokens)} / Out{" "}
                  {formatTokenCount(item.outputTokens)}
                </span>
                {item.costTotal > 0 && (
                  <span>· {formatCost(item.costTotal)}</span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
              <span>{formatDateTime(item.lastRunAt)}</span>
              <ArrowUpRightIcon
                className="size-4 text-muted-foreground"
                aria-hidden="true"
              />
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}
