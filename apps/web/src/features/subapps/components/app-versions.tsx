import { useEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { cn } from "cn"
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  HistoryIcon,
  CheckCircle2Icon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  MinusCircleIcon,
  PackageIcon,
  PackageOpenIcon,
  PackageSearchIcon,
  RefreshCwIcon,
  RocketIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  TerminalIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { FloatingSheet } from "@/components/shared/floating-sheet"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { SheetClose, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatDateTime } from "@/lib/format-date-time"
import { subAppsApi } from "../api/subapps-api"
import {
  STEP_LABEL,
  formatBytes,
  formatRelative,
  manifestLabel,
  stripAnsi,
} from "../model/format"
import { useMarket } from "../model/market"
import {
  DEPLOYMENT_STATUS,
  DEPLOYMENT_TRIGGER,
  CONTAINER_SOURCE,
  RELEASE_SOURCE,
  STEP_STATUS,
  VERSION_TAB,
  type ContainerBuild,
  type Deployment,
  type Release,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { ConfigComparison, ConfigSnapshot } from "./config-comparison"
import { RolloutPipeline } from "./publication-pipeline"
import { ReleaseVersionDialog } from "./release-version-field"
import {
  DeploymentHistoryLink,
  ReleaseActions,
  SourceCard,
  SourcePanel,
  sourceLabels,
} from "./source-panel"
import { RegionError } from "./region-error"
import { AppStatusBadge, DeploymentStatusBadge } from "./status-badges"

const SOURCE_LABEL: Record<string, string> = {
  ...sourceLabels,
  [RELEASE_SOURCE.UPLOAD]: "手动上传",
  [RELEASE_SOURCE.CATALOG]: "应用市场",
}

const STEP_META = {
  [STEP_STATUS.DONE]: {
    label: "完成",
    icon: CheckCircle2Icon,
    iconClass: "text-success-foreground dark:text-success",
  },
  [STEP_STATUS.SKIPPED]: {
    label: "跳过",
    icon: MinusCircleIcon,
    iconClass: "text-muted-foreground",
  },
  [STEP_STATUS.FAILED]: {
    label: "失败",
    icon: XCircleIcon,
    iconClass: "text-destructive",
  },
}

/** 计算单次部署总耗时文案。 */
function formatDeploymentDuration(row: Deployment): string | null {
  if (!row.finishedAt) return null
  const ms = Date.parse(row.finishedAt) - Date.parse(row.createdAt)
  if (!Number.isFinite(ms) || ms < 0) return null
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toLocaleString("zh-CN", { maximumFractionDigits: 2 })} 秒`
}

/** 统一处理列表加载和异常，刷新操作由各列表放入自己的工具栏。 */
function VersionPanel<T>({
  title,
  resource,
  emptyTitle,
  action,
  tools,
  secondary = false,
  children,
}: {
  title: string
  resource: ReturnType<typeof useResource<T[]>>
  emptyTitle: string
  action: ReactNode
  tools?: ReactNode
  secondary?: boolean
  children: (items: T[], controls: ReactNode) => ReactNode
}) {
  const { reload: reloadApp } = useAppContext()
  const { data, error, loading, reload } = resource
  const controls = (
    <>
      {tools}
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        disabled={loading}
        aria-label={"刷新" + title}
        onClick={() => void Promise.all([reloadApp(), reload()])}
      >
        {loading ? (
          <Spinner aria-hidden="true" />
        ) : (
          <RefreshCwIcon aria-hidden="true" />
        )}
      </Button>
    </>
  )
  return (
    <section
      className="@container/history flex min-w-0 flex-col gap-4"
      aria-busy={loading}
    >
      {!secondary && <h1 className="sr-only">{title}</h1>}
      {error && <RegionError message={error} onRetry={() => void reload()} />}
      {data?.length ? (
        children(data, controls)
      ) : loading ? (
        <div
          role="status"
          aria-label={"正在加载" + title}
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-3/4" />
        </div>
      ) : (
        !error && (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PackageIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>{emptyTitle}</EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {action}
                  {controls}
                </div>
              </EmptyContent>
            </Empty>
          </Card>
        )
      )}
    </section>
  )
}

/** 只按此次部署的编号查找配置，找不到时禁止误展示当前线上值。 */
function DeploymentConfig({ number }: { number: number }) {
  const { app } = useAppContext()
  const { data, error, reload, loading } = useResource(
    (signal) => subAppsApi.configs(app.id, signal),
    [app.id]
  )
  const snapshot = data?.find((item) => item.number === number)
  if (loading)
    return (
      <div
        role="status"
        aria-label="正在加载配置"
        className="flex flex-col gap-3"
      >
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  if (error || !snapshot)
    return (
      <RegionError
        message={error || "找不到配置快照 #" + number}
        onRetry={() => void reload()}
      />
    )
  return (
    <ConfigSnapshot
      current={snapshot}
      manifest={app.liveManifest ?? undefined}
    />
  )
}

/** 显示发布中的检查点、已完成的步骤和关联配置。 */
function DeploymentHistory({
  items,
  onRollback,
  busy,
  onPreview,
}: {
  items: Deployment[]
  onRollback: (row: Deployment) => void
  busy: boolean
  onPreview: (row: Deployment) => void
}) {
  const { app } = useAppContext()
  return (
    <Accordion key={items[0].id} defaultValue={[items[0].id]}>
      {items.map((row) => {
        const rollback = row.trigger === DEPLOYMENT_TRIGGER.ROLLBACK
        const error = stripAnsi(row.error)
        const duration = formatDeploymentDuration(row)
        const totalStepMs = row.steps.reduce(
          (sum, step) => sum + Math.max(0, step.durationMs),
          0
        )

        return (
          <AccordionItem
            key={row.id}
            value={row.id}
            className="border-b border-border/60 last:border-b-0"
          >
            <AccordionTrigger
              type="button"
              className="group min-w-0 items-center gap-3 rounded-none px-4 hover:no-underline"
            >
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                {rollback ? (
                  <RotateCcwIcon
                    className="size-4 text-muted-foreground transition-colors group-hover:text-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <RocketIcon
                    className="size-4 text-muted-foreground transition-colors group-hover:text-foreground"
                    aria-hidden="true"
                  />
                )}
                <span className="font-semibold text-foreground tabular-nums">
                  部署 #{row.number}
                </span>
                <DeploymentStatusBadge status={row.status} />
                <span className="inline-flex items-center gap-1 font-mono text-xs font-normal text-muted-foreground tabular-nums">
                  {row.releaseVersion}
                </span>
                {duration && (
                  <span className="hidden items-center gap-1 text-xs font-normal text-muted-foreground tabular-nums @lg/history:inline-flex">
                    <ClockIcon aria-hidden="true" className="size-3" />
                    {duration}
                  </span>
                )}
                <time
                  className="ms-auto text-xs font-normal text-muted-foreground tabular-nums"
                  dateTime={row.createdAt}
                  title={formatDateTime(row.createdAt)}
                >
                  {formatRelative(row.createdAt)}
                </time>
              </span>
            </AccordionTrigger>
            <AccordionContent
              render={
                <div className="[--radix-accordion-content-height:var(--accordion-panel-height)] motion-reduce:animate-none!" />
              }
            >
              <div className="flex min-w-0 flex-col gap-4 px-4 pt-1 pb-4 [&_a]:no-underline!">
                {error && (
                  <Alert variant="destructive">
                    <AlertCircleIcon aria-hidden="true" />
                    <AlertDescription className="wrap-anywhere whitespace-pre-wrap">
                      {error}
                    </AlertDescription>
                  </Alert>
                )}
                {row.recovery && (
                  <div className="text-xs wrap-anywhere text-muted-foreground">
                    {stripAnsi(row.recovery)}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
                  <span className="wrap-anywhere">
                    操作人 {row.deployedBy || "—"}
                  </span>
                  <span>
                    {rollback ? `回退到 #${row.rollbackOf}` : "配置部署"}
                  </span>
                  <time dateTime={row.createdAt}>
                    开始于 {formatDateTime(row.createdAt)}
                  </time>
                  <span className="@lg/history:hidden">
                    {duration ? "耗时 " + duration : "进行中"}
                  </span>
                </div>

                {row.status === DEPLOYMENT_STATUS.RUNNING && (
                  <RolloutPipeline deployment={row} />
                )}
                {row.steps.length > 0 && (
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-medium text-muted-foreground">
                        部署步骤
                      </h3>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {
                          row.steps.filter(
                            (step) => step.status === STEP_STATUS.DONE
                          ).length
                        }{" "}
                        / {row.steps.length} 完成
                      </span>
                    </div>
                    <ol className="flex flex-col">
                      {row.steps.map((step) => {
                        const {
                          icon: Icon,
                          label,
                          iconClass,
                        } = STEP_META[step.status]
                        const detail = stripAnsi(step.detail)
                        const share =
                          totalStepMs > 0 && step.durationMs > 0
                            ? Math.max(
                                8,
                                Math.round(
                                  (step.durationMs / totalStepMs) * 100
                                )
                              )
                            : 0
                        return (
                          <li key={step.name} className="group/step flex gap-3">
                            <span className="flex flex-col items-center gap-1 pt-1">
                              <Icon
                                className={cn("size-4 shrink-0", iconClass)}
                                aria-hidden="true"
                              />
                              <span className="mb-1 w-px flex-1 bg-border group-last/step:hidden" />
                            </span>
                            <div className="flex min-w-0 flex-1 flex-col gap-1.5 group-not-last/step:pb-3.5">
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="font-medium wrap-anywhere">
                                    {STEP_LABEL[step.name] ?? step.name}
                                  </span>
                                  {step.status !== STEP_STATUS.DONE && (
                                    <Badge
                                      variant={
                                        step.status === STEP_STATUS.FAILED
                                          ? "destructive-light"
                                          : "outline"
                                      }
                                    >
                                      {label}
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-2.5">
                                  {share > 0 && (
                                    <span
                                      aria-hidden="true"
                                      className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block"
                                    >
                                      <span
                                        style={{ width: `${share}%` }}
                                        className={cn(
                                          "block h-full rounded-full",
                                          step.status === STEP_STATUS.FAILED
                                            ? "bg-destructive"
                                            : "bg-foreground/30"
                                        )}
                                      />
                                    </span>
                                  )}
                                  <span className="min-w-14 text-end font-mono text-xs text-muted-foreground tabular-nums">
                                    {step.durationMs > 0
                                      ? `${step.durationMs} ms`
                                      : "< 1 ms"}
                                  </span>
                                </div>
                              </div>
                              {detail && detail !== error && (
                                <p className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                                  {detail}
                                </p>
                              )}
                            </div>
                          </li>
                        )
                      })}
                    </ol>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={
                      <Link
                        to={`/apps/${app.id}/events?deployment=${row.id}`}
                      />
                    }
                  >
                    <TerminalIcon aria-hidden="true" />
                    运行日志
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-haspopup="dialog"
                    onClick={() => onPreview(row)}
                  >
                    <SlidersHorizontalIcon aria-hidden="true" />
                    查看配置快照 #{row.configNumber}
                  </Button>
                  {row.status === DEPLOYMENT_STATUS.SUPERSEDED && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      className="ms-auto"
                      onClick={() => onRollback(row)}
                    >
                      <RotateCcwIcon aria-hidden="true" />
                      回退到 #{row.number}
                    </Button>
                  )}
                </div>
              </div>
            </AccordionContent>
          </AccordionItem>
        )
      })}
    </Accordion>
  )
}

const metaDot = (
  <span
    aria-hidden="true"
    className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
  />
)

const RELEASE_BATCH_SIZE = 10

/** 将待部署版本和当前版本置顶，按需展开制品信息，保留其他版本的登记顺序。 */
function ReleaseList({
  items,
  query,
  clear,
}: {
  items: Release[]
  query: string
  clear: () => void
}) {
  const { app } = useAppContext()
  const [limit, setLimit] = useState(RELEASE_BATCH_SIZE)
  const keyword = query.trim().toLowerCase()
  // 回退后当前版本可能很早，必须在截取首批记录前将它移到前面。
  const pending = items.find((item) => item.number === app.pendingRelease)
  const live = items.find((item) => item.live)
  const prioritized = [
    ...new Set([pending, live, ...items].filter((item) => item !== undefined)),
  ]
  const ordered = keyword
    ? prioritized.filter((item) =>
        [
          item.version,
          item.digest,
          item.provenance?.revision ?? "",
          SOURCE_LABEL[item.source] ?? item.source,
        ].some((value) => value.toLowerCase().includes(keyword))
      )
    : prioritized

  return (
    <Card size="sm">
      <CardContent className="flex min-w-0 flex-col gap-3">
        {ordered.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>没有匹配的版本</EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Button type="button" size="sm" variant="outline" onClick={clear}>
                清空搜索
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Accordion>
            {ordered.slice(0, limit).map((item) => (
              <ReleaseItem key={item.id} item={item} />
            ))}
          </Accordion>
        )}
        {ordered.length > limit && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setLimit(limit + RELEASE_BATCH_SIZE)}
          >
            显示更多（剩余 {ordered.length - limit} 个）
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

/** 版本号标识不可变制品，配置快照在对应的部署详情中查看。 */
function ReleaseItem({ item }: { item: Release }) {
  const { app } = useAppContext()
  const { api, web } = item.manifest.components
  const pending = item.number === app.pendingRelease
  return (
    <AccordionItem value={item.id}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @md/history:gap-4">
        <AccordionTrigger
          type="button"
          className="group/release min-w-0 items-center gap-2 hover:no-underline"
        >
          <span className="grid min-w-0 flex-1 items-center gap-1 @2xl/history:grid-cols-[12rem_minmax(0,1fr)_auto] @2xl/history:gap-4">
            <span className="flex flex-wrap items-center gap-2">
              <PackageIcon
                aria-hidden="true"
                className="size-4 text-muted-foreground group-aria-expanded/release:hidden"
              />
              <PackageOpenIcon
                aria-hidden="true"
                className="hidden size-4 group-aria-expanded/release:block"
              />
              <span className="font-mono font-semibold wrap-anywhere tabular-nums">
                {item.version}
              </span>
              {item.live ? (
                <Badge variant="success-light">当前版本</Badge>
              ) : (
                pending && <Badge variant="info-light">待部署</Badge>
              )}
              <span className="sr-only">制品详情</span>
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs font-normal text-muted-foreground @2xl/history:text-sm">
              <span>{SOURCE_LABEL[item.source] ?? item.source}</span>
              {metaDot}
              <span>{manifestLabel(item.manifest)}</span>
            </span>
            <time
              dateTime={item.createdAt}
              className="text-xs font-normal text-muted-foreground tabular-nums"
            >
              <span className="sr-only">登记时间</span>
              {formatDateTime(item.createdAt)}
            </time>
          </span>
        </AccordionTrigger>
        <Button
          nativeButton={false}
          className="@md/history:min-w-24"
          size="sm"
          variant={pending ? "outline" : "ghost"}
          render={<Link to={`/apps/${app.id}/configure/${item.id}`} />}
        >
          {item.live ? "修改配置" : pending ? "继续配置" : "配置部署"}
          <span className="sr-only">版本 {item.version}</span>
          <ArrowRightIcon aria-hidden="true" />
        </Button>
      </div>
      <AccordionContent
        render={
          <div className="[--radix-accordion-content-height:var(--accordion-panel-height)] motion-reduce:animate-none!" />
        }
      >
        <dl className="grid grid-cols-2 gap-4 border-t border-dashed pt-3 @lg/history:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] [&_dd]:flex [&_dd]:min-h-6 [&_dd]:items-center [&_dt]:text-xs [&_dt]:text-muted-foreground">
          {item.live && (
            <div>
              <dt>运行状态</dt>
              <dd>
                <AppStatusBadge status={app.status} />
              </dd>
            </div>
          )}
          <div className="min-w-0">
            <dt>制品</dt>
            <dd className="flex-wrap gap-x-2 tabular-nums">
              <span>{formatBytes(item.sizeBytes)}</span>
              {metaDot}
              <span>{item.fileCount} 个文件</span>
            </dd>
          </div>
          {item.provenance && (
            <div className="min-w-0">
              <dt>来源标识</dt>
              <dd>
                <CopyableMetaValue
                  preview
                  label="来源标识"
                  value={item.provenance.revision}
                  displayValue={item.provenance.revision
                    .replace(/^sha256:/, "")
                    .slice(0, 12)}
                />
              </dd>
            </div>
          )}
          {item.platform && (
            <div className="min-w-0">
              <dt>运行平台</dt>
              <dd className="font-mono wrap-anywhere">{item.platform}</dd>
            </div>
          )}
          {api && (
            <div>
              <dt>服务端口</dt>
              <dd className="font-mono tabular-nums">{api.port}</dd>
            </div>
          )}
          {web && (
            <div className="min-w-0">
              <dt>页面入口</dt>
              <dd>
                <CopyableMetaValue preview label="页面入口" value={web.entry} />
              </dd>
            </div>
          )}
          <div className="min-w-0">
            <dt>制品摘要</dt>
            <dd>
              <CopyableMetaValue
                preview
                label="制品摘要"
                value={item.digest}
                displayValue={item.digest.slice(0, 12)}
              />
            </dd>
          </div>
        </dl>
      </AccordionContent>
    </AccordionItem>
  )
}

/** 复制完整参数值，预览模式下常显复制入口并在悬停或聚焦时展示原文。 */
function CopyableMetaValue({
  value,
  displayValue,
  preview = false,
  label,
}: {
  value: string
  displayValue?: string
  preview?: boolean
  label: string
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [])

  /** 复制完整参数值，并在复制失败时提示用户。 */
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`已复制${label}`)
      setCopied(true)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("无法写入剪贴板")
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={() => void copy()}
            aria-label={`复制${label} ${value}`}
            className="group/copy inline-flex max-w-full items-center gap-1.5 rounded-sm px-1 py-0.5 font-mono text-xs text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        }
      >
        <span className="truncate">{displayValue ?? value}</span>
        {copied ? (
          <CheckIcon aria-hidden="true" className="size-3 shrink-0" />
        ) : (
          <CopyIcon
            aria-hidden="true"
            className={cn(
              "size-3 shrink-0 text-muted-foreground",
              preview
                ? "transition-colors group-hover/copy:text-foreground"
                : "opacity-0 transition-opacity duration-150 group-hover/copy:opacity-100 group-focus-visible/copy:opacity-100"
            )}
          />
        )}
      </TooltipTrigger>
      <TooltipContent>
        {copied ? (
          "已复制"
        ) : preview ? (
          <span className="flex min-w-0 flex-col gap-1">
            <span>点击复制{label}</span>
            <span className="font-mono wrap-anywhere">{value}</span>
          </span>
        ) : (
          `点击复制${label}`
        )}
      </TooltipContent>
    </Tooltip>
  )
}

const showReleases = (
  <Button
    nativeButton={false}
    variant="outline"
    size="sm"
    render={<Link to={`?tab=${VERSION_TAB.RELEASES}`} />}
  >
    <PackageIcon aria-hidden="true" />
    查看可部署版本
  </Button>
)

/** 部署记录共用搜索和刷新栏，候选版本发布期间自动更新。 */
function DeploymentsPage() {
  const { app, reload } = useAppContext()
  const [preview, setPreview] = useState<Deployment | null>(null)
  const [failuresOnly, setFailuresOnly] = useState(false)
  const [keyword, setKeyword] = useState("")
  const { refreshMarket } = useMarket()
  const history = useResource(
    (signal) => subAppsApi.deployments(app.id, signal),
    [app.id, app.liveDeploymentId]
  )
  const [target, setTarget] = useState<Deployment | null>(null)
  const [busy, setBusy] = useState(false)

  const latest = history.data?.[0]
  const refreshHistory = history.reload
  const tracked = useRef<string | undefined>(undefined)
  // Refresh the app header only after the observed candidate settles.
  useEffect(() => {
    if (!latest || history.error || history.loading) return
    if (latest.status === DEPLOYMENT_STATUS.RUNNING) {
      tracked.current = latest.id
      const timer = window.setTimeout(() => void refreshHistory(), 1000)
      return () => window.clearTimeout(timer)
    }
    if (tracked.current) {
      tracked.current = undefined
      void Promise.all([reload(), refreshMarket()])
    }
  }, [
    history.error,
    history.loading,
    latest,
    refreshHistory,
    reload,
    refreshMarket,
  ])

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
      setTarget(null)
    }
  }

  const live = app.liveManifest
  const publishedAt = history.data?.find(
    (row) => row.id === app.liveDeploymentId
  )?.finishedAt
  return (
    <>
      <VersionPanel
        title="部署记录"
        resource={history}
        emptyTitle="还没有部署记录"
        action={showReleases}
        tools={
          <>
            <Button
              nativeButton={false}
              variant="outline"
              size="sm"
              render={<Link to={`?tab=${VERSION_TAB.CONFIGS}`} />}
            >
              <HistoryIcon aria-hidden="true" />
              配置历史
            </Button>
            {app.pendingRelease > 0 && (
              <Button
                nativeButton={false}
                size="sm"
                render={<Link to={`?tab=${VERSION_TAB.RELEASES}`} />}
              >
                查看待部署版本 {app.pendingVersion}
              </Button>
            )}
          </>
        }
      >
        {(items, controls) => {
          const term = keyword.trim().toLowerCase()
          const failures = items.filter(
            (row) => row.status === DEPLOYMENT_STATUS.FAILED
          )
          const visible = (failuresOnly ? failures : items).filter(
            (row) =>
              !term ||
              [
                `#${row.number}`,
                row.releaseVersion,
                `配置快照 #${row.configNumber}`,
                row.deployedBy,
                row.error,
              ].some((text) => text?.toLowerCase().includes(term))
          )
          return (
            <div className="flex min-w-0 flex-col gap-4">
              {live && (
                <Card className="min-w-0">
                  <CardHeader className="flex items-center justify-between gap-2">
                    <CardTitle>当前部署</CardTitle>
                    <AppStatusBadge status={app.status} />
                  </CardHeader>
                  <CardContent>
                    <dl className="grid grid-cols-1 gap-3 text-sm @lg/history:grid-cols-2 @4xl/history:grid-cols-3 [&_dt]:text-xs [&>div]:flex [&>div]:min-w-0 [&>div]:flex-col [&>div]:gap-1">
                      <div>
                        <dt className="text-muted-foreground">线上版本</dt>
                        <dd className="font-mono tabular-nums">
                          {app.liveVersion}
                        </dd>
                      </div>
                      {publishedAt && (
                        <div>
                          <dt className="text-muted-foreground">上线时间</dt>
                          <dd className="tabular-nums">
                            {formatDateTime(publishedAt)}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt className="text-muted-foreground">运行方式</dt>
                        <dd>{manifestLabel(live)}</dd>
                      </div>
                      {live.components.web && (
                        <div>
                          <dt className="shrink-0 text-muted-foreground">
                            页面入口
                          </dt>
                          <dd className="min-w-0">
                            <CopyableMetaValue
                              value={live.components.web.entry}
                              label="页面入口"
                            />
                          </dd>
                        </div>
                      )}
                      {live.components.api && (
                        <>
                          <div>
                            <dt className="shrink-0 text-muted-foreground">
                              服务端口
                            </dt>
                            <dd className="min-w-0">
                              <CopyableMetaValue
                                value={String(live.components.api.port)}
                                label="服务端口"
                              />
                            </dd>
                          </div>
                          {live.components.api.healthCheckPath && (
                            <div>
                              <dt className="shrink-0 text-muted-foreground">
                                健康检查
                              </dt>
                              <dd className="min-w-0">
                                <CopyableMetaValue
                                  value={live.components.api.healthCheckPath}
                                  label="健康检查路径"
                                />
                              </dd>
                            </div>
                          )}
                        </>
                      )}
                    </dl>
                  </CardContent>
                </Card>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <InputGroup className="max-w-xs">
                  <InputGroupAddon>
                    <SearchIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="search"
                    aria-label="搜索部署记录"
                    placeholder="搜索编号、版本、操作人或错误"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                  />
                </InputGroup>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={failuresOnly ? "secondary" : "outline"}
                    aria-pressed={failuresOnly}
                    onClick={() => setFailuresOnly(!failuresOnly)}
                  >
                    <AlertCircleIcon aria-hidden="true" />
                    仅看失败 {failures.length}
                  </Button>
                  {controls}
                </div>
              </div>
              {visible.length ? (
                <Card className="min-w-0" size="sm">
                  <DeploymentHistory
                    items={visible}
                    onRollback={setTarget}
                    busy={busy}
                    onPreview={setPreview}
                  />
                </Card>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>没有匹配的部署记录</EmptyTitle>
                  </EmptyHeader>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setFailuresOnly(false)
                      setKeyword("")
                    }}
                  >
                    清除筛选
                  </Button>
                </Empty>
              )}
            </div>
          )
        }}
      </VersionPanel>
      <FloatingSheet
        open={!!preview}
        onOpenChange={(open) => {
          if (!open) setPreview(null)
        }}
      >
        <SheetHeader className="flex-row items-center justify-between border-b">
          <SheetTitle>
            部署 #{preview?.number} · 配置快照 #{preview?.configNumber}
          </SheetTitle>
          <SheetClose
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="关闭配置预览"
              />
            }
          >
            <XIcon aria-hidden="true" />
          </SheetClose>
        </SheetHeader>
        <div className="@container/history min-h-0 flex-1 overflow-y-auto p-4">
          {preview && <DeploymentConfig number={preview.configNumber} />}
        </div>
      </FloatingSheet>
      <AlertDialog
        open={!!target}
        onOpenChange={(open) => {
          if (!open && !busy) setTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>回退到部署 #{target?.number}？</AlertDialogTitle>
            <AlertDialogDescription>
              将重新启用版本 {target?.releaseVersion} 和配置快照 #
              {target?.configNumber}
              ，包括当时的密钥、网络和应用权限。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={busy}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              disabled={busy}
              onClick={() => void rollback()}
            >
              {busy ? "回退中…" : "确认回退"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** 所有应用共享版本列表和配置流程，按来源提供实际可用的发布操作。 */
function ReleasesPage() {
  const { app, reload, pickRelease } = useAppContext()
  const { refreshMarket } = useMarket()
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState("")
  const [bundleVersion, setBundleVersion] = useState<string>()
  const releases = useResource(
    (signal) => subAppsApi.releases(app.id, signal),
    [app.id, app.liveDeploymentId]
  )

  const buildCommand = `pnpm app:build:local ${app.slug} "/path/to/project"`

  /** 复制命令模板，源码目录由操作者指定。 */
  async function copyBuildCommand() {
    try {
      await navigator.clipboard.writeText(buildCommand)
      toast.success("已复制构建命令模板", {
        description:
          "请替换为实际源码目录，在工作台根目录执行后点击「检查并登记」。",
      })
    } catch {
      toast.error("无法写入剪贴板", {
        description: `在工作台根目录执行 ${buildCommand}`,
      })
    }
  }

  /** 检查已构建的系统包，登记后保留当前部署。 */
  async function importSystemBundle(version: string) {
    setBusy(true)
    try {
      const installed = await subAppsApi.prepareSystem(app.slug, version)
      setBundleVersion(undefined)
      setQuery("")
      await Promise.all([reload(), releases.reload(), refreshMarket()])
      toast.success(
        installed.releaseId === app.catalogReleaseId
          ? "没有新的系统包"
          : "已登记系统包，请在版本列表选择对应版本进行配置"
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "登记失败，请重试")
    } finally {
      setBusy(false)
    }
  }

  const releaseCount = releases.data?.length ?? 0
  const latest = releases.data?.[0]
  const pending = releases.data?.find(
    (item) => item.number === app.pendingRelease
  )
  const source =
    latest?.source ??
    (app.systemSource
      ? CONTAINER_SOURCE.LOCAL
      : app.catalogReleaseId
        ? RELEASE_SOURCE.CATALOG
        : RELEASE_SOURCE.UPLOAD)
  const offlineSystem = app.system && !app.systemSource
  const check = offlineSystem && (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            aria-haspopup="dialog"
            onClick={() => setBundleVersion(app.nextReleaseVersion)}
          />
        }
      >
        {busy ? (
          <Spinner aria-hidden="true" />
        ) : (
          <PackageSearchIcon aria-hidden="true" />
        )}
        {busy ? "检查中…" : "导入系统包"}
      </TooltipTrigger>
      <TooltipContent>
        检查已构建的系统包，有更新时登记版本，当前部署保持不变
      </TooltipContent>
    </Tooltip>
  )
  const sourceActions = (
    <>
      {import.meta.env.DEV && !app.buildEnabled && offlineSystem && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={copyBuildCommand}
              />
            }
          >
            <TerminalIcon aria-hidden="true" />
            复制构建命令模板
          </TooltipTrigger>
          <TooltipContent>
            请将 /path/to/project 替换为实际源码目录
          </TooltipContent>
        </Tooltip>
      )}
      {check}
      {offlineSystem && (
        <ReleaseVersionDialog
          title="导入系统包"
          action="检查并登记"
          busy={busy}
          version={bundleVersion}
          onChange={setBundleVersion}
          onSubmit={importSystemBundle}
        />
      )}
    </>
  )

  /** 新制品可能不匹配之前的搜索词，构建成功后让用户直接看到目标版本。 */
  async function showBuildResult(job: ContainerBuild) {
    if (job.releaseId) setQuery("")
    await releases.reload()
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <h1 className="sr-only">版本发布</h1>
      {app.buildEnabled ? (
        <SourcePanel key={app.id} withVersions onComplete={showBuildResult} />
      ) : (
        <SourceCard
          summary={
            releases.data ? (
              <>
                <CardTitle className="flex min-w-0 items-center gap-2">
                  <PackageIcon aria-hidden="true" className="size-4 shrink-0" />
                  {SOURCE_LABEL[source] ?? source}
                  <span className="truncate text-sm font-normal text-muted-foreground">
                    {app.slug}
                  </span>
                </CardTitle>
                {app.lastDeployment ? (
                  <DeploymentHistoryLink deployment={app.lastDeployment} />
                ) : (
                  latest && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <HistoryIcon aria-hidden="true" className="size-3" />
                      最近登记 {latest.version}
                      <time dateTime={latest.createdAt}>
                        {formatDateTime(latest.createdAt)}
                      </time>
                    </div>
                  )
                )}
              </>
            ) : releases.error ? (
              <CardTitle>部署来源</CardTitle>
            ) : (
              <Skeleton className="h-6 w-44" />
            )
          }
          actions={
            <ReleaseActions
              allowUpload={Boolean(pending)}
              primary={
                pending ? (
                  <Button
                    size="sm"
                    nativeButton={false}
                    render={
                      <Link to={`/apps/${app.id}/configure/${pending.id}`} />
                    }
                  >
                    配置新版本
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    type="button"
                    disabled={!releases.data || app.systemSource}
                    aria-haspopup={
                      app.catalogReleaseId || app.systemSource
                        ? undefined
                        : "dialog"
                    }
                    onClick={pickRelease}
                  >
                    配置新版本
                  </Button>
                )
              }
            />
          }
        />
      )}
      <VersionPanel
        title="已有版本"
        secondary
        resource={releases}
        emptyTitle="还没有可部署的版本"
        tools={
          <>
            {latest && (
              <InputGroup className="min-w-0 flex-1 basis-36 @max-xl/history:order-last @max-xl/history:basis-full @xl/history:w-60 @xl/history:flex-none">
                <InputGroupAddon>
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="搜索版本号、来源或摘要"
                  placeholder="搜索版本号、来源或摘要"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </InputGroup>
            )}
            {sourceActions}
          </>
        }
        action={null}
      >
        {(items, controls) => (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="mr-auto flex items-center gap-2 text-sm font-medium">
                已有版本
                <Badge variant="outline">{releaseCount}</Badge>
              </h2>
              {controls}
            </div>
            <ReleaseList
              key={query}
              items={items}
              query={query}
              clear={() => setQuery("")}
            />
          </>
        )}
      </VersionPanel>
    </div>
  )
}

/** 版本发布负责编辑，部署记录和配置历史只按需读取各自的数据。 */
export function AppVersions() {
  const { versionTab } = useAppContext()
  switch (versionTab) {
    case VERSION_TAB.HISTORY:
      return <DeploymentsPage />
    case VERSION_TAB.RELEASES:
      return <ReleasesPage />
    case VERSION_TAB.CONFIGS:
      return <ConfigHistory />
  }
}

/** 保留已保存但未发布的配置，与线上和历史版本一起查看、对比。 */
function ConfigHistory() {
  const { app } = useAppContext()
  const configs = useResource(
    (signal) => subAppsApi.configs(app.id, signal),
    [app.id, app.liveDeploymentId]
  )

  return (
    <VersionPanel
      title="配置历史"
      resource={configs}
      emptyTitle="尚未保存配置"
      action={showReleases}
      tools={
        <Button
          nativeButton={false}
          size="sm"
          variant="outline"
          render={<Link to={`?tab=${VERSION_TAB.HISTORY}`} />}
        >
          <ArrowLeftIcon aria-hidden="true" />
          返回部署记录
        </Button>
      }
    >
      {(items, controls) => (
        <ConfigComparison
          actions={controls}
          configs={items}
          manifest={app.liveManifest ?? undefined}
        />
      )}
    </VersionPanel>
  )
}
