import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router"
import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowUpRightIcon,
  BellIcon,
  LayersIcon,
  ThumbsDownIcon,
  RefreshCwIcon,
  SearchIcon,
  WrenchIcon,
} from "lucide-react"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { traceApi } from "../api/trace-api"
import {
  TRACE_FEEDBACK_FILTER,
  type TraceOverview,
  type TraceRunSummary,
} from "../types/trace"
import {
  formatCost,
  formatDurationMs,
  formatPercent,
  formatTokenCount,
  traceStatusBadgeVariant,
} from "../utils/trace-helpers"
import { TraceSessionList } from "./trace-session-list"
import { TraceSettingsDialog } from "./trace-settings-dialog"

/** 看板列表视图：按单次执行或按会话汇总。 */
const OVERVIEW_LIST_VIEW = { RUNS: "runs", SESSIONS: "sessions" } as const

type OverviewListView =
  (typeof OVERVIEW_LIST_VIEW)[keyof typeof OVERVIEW_LIST_VIEW]

/** 全局 Trace 可观测看板：KPI 指标、多维筛选 Run 列表与高频工具统计。 */
export function TraceOverviewPage() {
  const navigate = useNavigate()

  const [days, setDays] = useState(7)
  const [overview, setOverview] = useState<TraceOverview | null>(null)
  const [runs, setRuns] = useState<TraceRunSummary[]>([])
  const [totalRuns, setTotalRuns] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  const [onlyError, setOnlyError] = useState(false)
  const [onlyCompaction, setOnlyCompaction] = useState(false)
  const [onlyWarning, setOnlyWarning] = useState(false)
  const [onlyNegative, setOnlyNegative] = useState(false)
  const [listView, setListView] = useState<OverviewListView>(
    OVERVIEW_LIST_VIEW.RUNS
  )
  const [settingsOpen, setSettingsOpen] = useState(false)

  const fetchAll = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const [ov, list] = await Promise.all([
          traceApi.overview(days, signal),
          traceApi.listRuns(
            {
              q: query.trim() || undefined,
              status: statusFilter || undefined,
              hasError: onlyError || undefined,
              hasCompaction: onlyCompaction || undefined,
              hasWarning: onlyWarning || undefined,
              feedback: onlyNegative
                ? TRACE_FEEDBACK_FILTER.NEGATIVE
                : undefined,
              limit: 40,
            },
            signal
          ),
        ])
        setOverview(ov)
        setRuns(list.items)
        setTotalRuns(list.total)
      } catch (err: unknown) {
        if (signal?.aborted) return
        setError(err instanceof Error ? err.message : "加载 Trace 看板失败")
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [
      days,
      query,
      statusFilter,
      onlyError,
      onlyCompaction,
      onlyWarning,
      onlyNegative,
    ]
  )

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void fetchAll(controller.signal)
    }, 120)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [fetchAll])

  const successRate =
    overview && overview.totalRuns > 0
      ? overview.completedRuns / overview.totalRuns
      : 0

  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-auto p-6">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            Agent 执行轨迹看板
          </h1>
          <p className="text-xs text-muted-foreground">
            全量追踪每次会话的上下文组装、压缩检查点、模型轮次与工具执行耗时。
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {[
            { label: "近 1 天", value: 1 },
            { label: "近 7 天", value: 7 },
            { label: "近 30 天", value: 30 },
            { label: "全部", value: 0 },
          ].map((opt) => (
            <Button
              key={opt.value}
              type="button"
              size="sm"
              variant={days === opt.value ? "secondary" : "ghost"}
              onClick={() => setDays(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setSettingsOpen(true)}
          >
            <BellIcon aria-hidden="true" />
            成本告警
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void fetchAll()}
          >
            <RefreshCwIcon aria-hidden="true" />
            刷新
          </Button>
        </div>
      </div>

      <TraceSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onSaved={() => void fetchAll()}
      />

      {overview?.costAlert.exceeded && (
        <Alert variant="warning">
          <AlertTriangleIcon aria-hidden="true" />
          <AlertDescription>
            今日模型成本 {formatCost(overview.costAlert.todayCost)}{" "}
            已超过每日告警阈值 {formatCost(overview.costAlert.dailyCostWarning)}
          </AlertDescription>
          <AlertAction>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setSettingsOpen(true)}
            >
              调整阈值
            </Button>
          </AlertAction>
        </Alert>
      )}

      {error && (
        <div className="flex items-center justify-between gap-2 border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive-foreground">
          <span>{error}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void fetchAll()}
          >
            重试
          </Button>
        </div>
      )}

      {/* KPI 卡片组 */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card size="sm">
          <CardHeader>
            <CardTitle>执行总览</CardTitle>
          </CardHeader>
          <CardContent>
            {loading && !overview ? (
              <Skeleton className="h-10 w-32" />
            ) : (
              <div className="flex flex-col gap-1 tabular-nums">
                <span className="text-2xl font-semibold tracking-tight text-foreground">
                  {overview?.totalRuns ?? 0}
                </span>
                <span className="text-xs text-muted-foreground">
                  成功率 {formatPercent(successRate)} · 失败{" "}
                  {overview?.failedRuns ?? 0} · 运行中{" "}
                  {overview?.runningRuns ?? 0}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>响应延迟</CardTitle>
          </CardHeader>
          <CardContent>
            {loading && !overview ? (
              <Skeleton className="h-10 w-32" />
            ) : (
              <div className="flex flex-col gap-1 tabular-nums">
                <span className="text-2xl font-semibold tracking-tight text-foreground">
                  {formatDurationMs(overview?.avgDurationMs ?? 0)}
                </span>
                <span className="text-xs text-muted-foreground">
                  P95 延迟 {formatDurationMs(overview?.p95DurationMs ?? 0)}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>Prompt Cache 命中率</CardTitle>
          </CardHeader>
          <CardContent>
            {loading && !overview ? (
              <Skeleton className="h-10 w-32" />
            ) : (
              <div className="flex flex-col gap-1 tabular-nums">
                <span className="text-2xl font-semibold tracking-tight text-foreground">
                  {formatPercent(overview?.cacheHitRate ?? 0)}
                </span>
                <span className="text-xs text-muted-foreground">
                  输入 {formatTokenCount(overview?.totalInputTokens ?? 0)} ·
                  缓存读 {formatTokenCount(overview?.totalCacheRead ?? 0)} ·
                  输出 {formatTokenCount(overview?.totalOutputTokens ?? 0)}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>工具与上下文压缩</CardTitle>
          </CardHeader>
          <CardContent>
            {loading && !overview ? (
              <Skeleton className="h-10 w-32" />
            ) : (
              <div className="flex flex-col gap-1 tabular-nums">
                <span className="text-2xl font-semibold tracking-tight text-foreground">
                  {overview?.toolCallCount ?? 0}
                </span>
                <span className="text-xs text-muted-foreground">
                  工具失败 {overview?.toolErrorCount ?? 0} · 压缩触发{" "}
                  {overview?.compactionCount ?? 0} 次
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>成本与反馈</CardTitle>
          </CardHeader>
          <CardContent>
            {loading && !overview ? (
              <Skeleton className="h-10 w-32" />
            ) : (
              <div className="flex flex-col gap-1 tabular-nums">
                <span className="text-2xl font-semibold tracking-tight text-foreground">
                  {formatCost(overview?.totalCost ?? 0)}
                </span>
                <span className="text-xs text-muted-foreground">
                  今日 {formatCost(overview?.costAlert.todayCost ?? 0)} · 有帮助{" "}
                  {overview?.feedbackPositive ?? 0} · 没帮助{" "}
                  {overview?.feedbackNegative ?? 0}
                  {overview?.avgQuality !== undefined &&
                    ` · 质量 ${overview.avgQuality.toFixed(1)}`}
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 主体：左侧 Run 追踪列表 + 右侧高频工具排行 */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="列表视图"
                className="flex items-center gap-1"
              >
                <Button
                  type="button"
                  size="sm"
                  variant={
                    listView === OVERVIEW_LIST_VIEW.RUNS ? "secondary" : "ghost"
                  }
                  aria-pressed={listView === OVERVIEW_LIST_VIEW.RUNS}
                  onClick={() => setListView(OVERVIEW_LIST_VIEW.RUNS)}
                >
                  执行记录 ({totalRuns})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    listView === OVERVIEW_LIST_VIEW.SESSIONS
                      ? "secondary"
                      : "ghost"
                  }
                  aria-pressed={listView === OVERVIEW_LIST_VIEW.SESSIONS}
                  onClick={() => setListView(OVERVIEW_LIST_VIEW.SESSIONS)}
                >
                  会话
                </Button>
              </div>
              <div className="relative w-60">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    listView === OVERVIEW_LIST_VIEW.RUNS
                      ? "搜索会话标题、模型或 Run ID"
                      : "搜索会话标题或会话 ID"
                  }
                  aria-label="搜索"
                  className="pl-8"
                />
              </div>
            </div>
            {listView === OVERVIEW_LIST_VIEW.RUNS && (
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: "全部状态", value: "" },
                  { label: "已完成", value: "completed" },
                  { label: "执行中", value: "running" },
                  { label: "失败", value: "failed" },
                ].map((st) => (
                  <Button
                    key={st.value}
                    type="button"
                    size="sm"
                    variant={statusFilter === st.value ? "secondary" : "ghost"}
                    onClick={() => setStatusFilter(st.value)}
                  >
                    {st.label}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant={onlyError ? "secondary" : "ghost"}
                  onClick={() => setOnlyError((v) => !v)}
                >
                  <AlertTriangleIcon aria-hidden="true" />
                  仅看异常
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={onlyCompaction ? "secondary" : "ghost"}
                  onClick={() => setOnlyCompaction((v) => !v)}
                >
                  <LayersIcon aria-hidden="true" />
                  触发压缩
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={onlyWarning ? "secondary" : "ghost"}
                  onClick={() => setOnlyWarning((v) => !v)}
                >
                  <AlertTriangleIcon aria-hidden="true" />
                  有告警
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={onlyNegative ? "secondary" : "ghost"}
                  onClick={() => setOnlyNegative((v) => !v)}
                >
                  <ThumbsDownIcon aria-hidden="true" />
                  没帮助
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent>
            <div
              key={listView}
              className="animate-in duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
            >
              {listView === OVERVIEW_LIST_VIEW.SESSIONS ? (
                <TraceSessionList
                  query={query}
                  onClearQuery={() => setQuery("")}
                />
              ) : loading && runs.length === 0 ? (
                <div className="flex flex-col gap-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : runs.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <ActivityIcon
                    className="size-6 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-foreground">
                    暂无匹配的追踪记录
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => navigate("/agent")}
                  >
                    前往发起对话
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {runs.map((run) => (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() =>
                        navigate(`/traces/sessions/${run.sessionId}`)
                      }
                      className="flex w-full items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-muted/40"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {run.sessionTitle || `会话 #${run.sessionId}`}
                          </span>
                          <Badge variant={traceStatusBadgeVariant(run.status)}>
                            {run.status}
                          </Badge>
                          {run.planMode && (
                            <Badge variant="info-light">Plan</Badge>
                          )}
                          {run.compactions > 0 && (
                            <Badge variant="warning-light">
                              压缩 ×{run.compactions}
                            </Badge>
                          )}
                          {run.errorCount > 0 && (
                            <Badge variant="destructive-light">
                              错误 ×{run.errorCount}
                            </Badge>
                          )}
                          {run.warningCount > 0 && (
                            <Badge variant="warning-light">
                              告警 ×{run.warningCount}
                            </Badge>
                          )}
                          {run.feedback === 1 && (
                            <Badge variant="success-light">有帮助</Badge>
                          )}
                          {run.feedback === 0 && (
                            <Badge variant="destructive-light">没帮助</Badge>
                          )}
                          {run.quality !== undefined && (
                            <Badge variant="outline">质量 {run.quality}</Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                          <span className="font-mono">
                            {run.modelId || "—"}
                          </span>
                          <span>· {run.spanCount} Spans</span>
                          <span>· {run.toolCalls} Tools</span>
                          {run.usage ? (
                            <span>
                              · In {formatTokenCount(run.usage.inputTokens)} /
                              Out {formatTokenCount(run.usage.outputTokens)}
                            </span>
                          ) : null}
                          {run.costTotal > 0 && (
                            <span>· {formatCost(run.costTotal)}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
                        <span>{formatDurationMs(run.durationMs)}</span>
                        <ArrowUpRightIcon
                          className="size-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* 高频工具排行 */}
        <Card>
          <CardHeader>
            <CardTitle>高频工具与耗时</CardTitle>
          </CardHeader>
          <CardContent>
            {!overview || overview.topTools.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <WrenchIcon
                  className="size-5 text-muted-foreground"
                  aria-hidden="true"
                />
                <p className="text-xs text-muted-foreground">
                  暂无工具调用统计
                </p>
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-border">
                {overview.topTools.map((tool) => (
                  <div
                    key={`${tool.category}-${tool.toolName}`}
                    className="flex items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-mono text-xs font-medium text-foreground">
                        {tool.toolName}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {tool.category}
                        {tool.errorCount > 0
                          ? ` · 失败 ${tool.errorCount}`
                          : ""}
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums">
                      <span className="font-medium text-foreground">
                        {tool.callCount} 次
                      </span>
                      <span className="text-muted-foreground">
                        均 {formatDurationMs(tool.avgDurationMs)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
