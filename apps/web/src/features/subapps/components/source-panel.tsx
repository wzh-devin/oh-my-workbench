import { type ReactNode, type Ref, useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import {
  Settings2Icon,
  UploadIcon,
  ArrowRightIcon,
  CircleArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PackageIcon,
  XIcon,
  RefreshCwIcon,
  HistoryIcon,
} from "lucide-react"
import { FloatingSheet } from "@/components/shared/floating-sheet"
import { SheetClose, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ButtonGroup, ButtonGroupSeparator } from "@/components/ui/button-group"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion"
import { ReleaseVersionDialog } from "./release-version-field"
import { CopyableDigest, WizardBody } from "./deploy-wizard"
import { BuildPipeline } from "./publication-pipeline"
import { buildPhaseLabel, formatRelative } from "../model/format"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"
import { subAppsApi } from "../api/subapps-api"
import { useResource } from "../model/use-resource"
import { useMarket } from "../model/market"
import {
  type BuildDraft,
  type ContainerBuild,
  type SubAppDetail,
  BUILD_PHASE,
  VERSION_TAB,
  CONTAINER_SOURCE,
} from "../model/types"
import { useAppContext } from "./app-detail-layout"
import { BuildSourceForm, SourceIcon, sourceLabels } from "./build-source-form"
import { DeploymentStatusBadge } from "./status-badges"
import { RegionError } from "./region-error"

export { sourceLabels }
const SOURCE_ACTION = {
  CHECK: "check",
  BUILD: "build",
  CONFIGURE: "configure",
} as const
type SourceAction = (typeof SOURCE_ACTION)[keyof typeof SOURCE_ACTION]

/** 来源行只展示检查结果，按需对比并复制本次检查与线上部署的标识。 */
function SourceCheckResult({
  revision,
  liveRevision,
}: {
  revision: string
  liveRevision?: string
}) {
  const updated = !!liveRevision && revision !== liveRevision
  const label = updated
    ? "来源有更新"
    : liveRevision
      ? "与线上一致"
      : "已读取来源"
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <Badge
            render={<button type="button" />}
            variant={
              updated
                ? "info-light"
                : liveRevision
                  ? "success-light"
                  : "outline"
            }
            className="cursor-pointer underline-offset-2 hover:underline"
          />
        }
      >
        {updated ? (
          <CircleArrowUpIcon aria-hidden />
        ) : (
          <CheckIcon aria-hidden />
        )}
        <span className={updated ? "dark:text-foreground" : undefined}>
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-[calc(100vw-2rem)]">
        <PopoverTitle>来源标识</PopoverTitle>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">本次检查</dt>
          <dd>
            <CopyableDigest label="本次检查的来源标识" value={revision} />
          </dd>
          {updated && (
            <>
              <dt className="text-muted-foreground">当前线上</dt>
              <dd>
                <CopyableDigest label="线上来源标识" value={liveRevision} />
              </dd>
            </>
          )}
        </dl>
      </PopoverContent>
    </Popover>
  )
}

/** 卡片简写本地目录和仓库地址，历史记录和配置向导保留完整来源。 */
function sourceLocation(
  source: NonNullable<SubAppDetail["buildSource"]>,
  compact = false
) {
  switch (source.kind) {
    case CONTAINER_SOURCE.GIT:
      return [
        compact
          ? source.repository
              .replace(/^https:\/\/[^/]+\//, "")
              .replace(/\.git$/, "")
          : source.repository,
        source.branch,
        ...(source.root === "." ? [] : [source.root]),
      ].join(" · ")
    case CONTAINER_SOURCE.IMAGE:
      return source.image
    case CONTAINER_SOURCE.WORKSPACE:
      return source.root ?? "自动查找项目目录"
    case CONTAINER_SOURCE.LOCAL:
      return compact
        ? source.root.slice(source.root.lastIndexOf("/") + 1)
        : source.root
  }
}

/** 用最近一次构建的摘要打开历史记录，完整来源和时间保留在抽屉内。 */
function BuildHistory({
  jobs,
  children,
}: {
  jobs: ContainerBuild[]
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const latest = jobs[0]
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="-ms-2 max-w-full gap-2 text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <HistoryIcon aria-hidden />
        构建记录
        {children}
        <time
          className="truncate font-normal tabular-nums"
          dateTime={latest.createdAt}
          title={formatDateTime(latest.createdAt)}
        >
          {formatRelative(latest.createdAt)}
        </time>
        <ChevronRightIcon aria-hidden />
      </Button>
      <FloatingSheet open={open} onOpenChange={setOpen}>
        <SheetHeader className="flex-row items-center justify-between border-b">
          <SheetTitle>最近构建记录</SheetTitle>
          <SheetClose
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="关闭构建记录"
              />
            }
          >
            <XIcon aria-hidden="true" />
          </SheetClose>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <Accordion defaultValue={[jobs[0].id]}>
            {jobs.map((job) => (
              <AccordionItem value={job.id} key={job.id}>
                <AccordionTrigger>
                  <span className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    <time dateTime={job.createdAt}>
                      {formatDateTime(job.createdAt)}
                    </time>
                    <span>{sourceLabels[job.source.kind]}</span>
                    <span>{buildPhaseLabel(job)}</span>
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="grid min-w-0 gap-3 text-xs">
                    <div className="grid gap-1 wrap-anywhere text-muted-foreground">
                      <span>{sourceLocation(job.source)}</span>
                      {job.revision && <code>{job.revision}</code>}
                      {job.finishedAt && (
                        <time dateTime={job.finishedAt}>
                          结束于 {formatDateTime(job.finishedAt)}
                        </time>
                      )}
                    </div>
                    <BuildPipeline job={job} />
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </FloatingSheet>
    </>
  )
}

/** 统一发布主操作和下拉菜单，仅在主操作另有来源时提供手动上传。 */
export function ReleaseActions({
  primary,
  children,
  menuRef,
  disabled,
  allowUpload,
}: {
  primary: ReactNode
  children?: ReactNode
  menuRef?: Ref<HTMLButtonElement>
  disabled?: boolean
  allowUpload: boolean
}) {
  const { app, pickRelease } = useAppContext()
  return (
    <ButtonGroup aria-label="发布操作" className="shrink-0">
      {primary}
      <ButtonGroupSeparator />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              ref={menuRef}
              type="button"
              size="icon-sm"
              aria-label="更多发布操作"
              disabled={disabled}
            />
          }
        >
          <ChevronDownIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {children}
          {allowUpload && !app.catalogReleaseId && !app.systemSource && (
            <DropdownMenuItem aria-haspopup="dialog" onClick={pickRelease}>
              <UploadIcon aria-hidden />
              上传部署包
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            render={
              <Link
                to={`/apps/${app.id}/versions?tab=${VERSION_TAB.CONFIGS}`}
              />
            }
          >
            <HistoryIcon aria-hidden />
            配置历史
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  )
}

/** 没有构建记录时仍可从来源卡片查看最近一次部署。 */
export function DeploymentHistoryLink({
  deployment,
}: {
  deployment: NonNullable<SubAppDetail["lastDeployment"]>
}) {
  return (
    <div className="flex min-w-0">
      <Button
        variant="ghost"
        size="xs"
        nativeButton={false}
        className="-ms-2 max-w-full gap-2 text-muted-foreground"
        render={<Link to={`?tab=${VERSION_TAB.HISTORY}`} />}
      >
        <HistoryIcon aria-hidden />
        部署记录
        <DeploymentStatusBadge status={deployment.status} />
        <time
          className="truncate font-normal tabular-nums"
          dateTime={deployment.createdAt}
          title={formatDateTime(deployment.createdAt)}
        >
          {formatRelative(deployment.createdAt)}
        </time>
        <ChevronRightIcon aria-hidden />
      </Button>
    </div>
  )
}

/** 所有发布来源共用同一张卡片，来源只提供摘要、操作和可选的构建进度。 */
export function SourceCard({
  summary,
  actions,
  children,
}: {
  summary: ReactNode
  actions: ReactNode
  children?: ReactNode
}) {
  return (
    <section className="@container/source min-w-0" aria-label="从部署来源发布">
      <Card>
        <CardHeader className="flex min-w-0 flex-col gap-3 @xl/source:flex-row @xl/source:items-center @xl/source:justify-between">
          <div className="flex max-w-full min-w-0 flex-col gap-1.5 @xl/source:flex-1">
            {summary}
          </div>
          {actions}
        </CardHeader>
        {children}
      </Card>
    </section>
  )
}

/** 工作区与外部来源共用检查、配置、构建和发布操作。 */
export function SourcePanel({
  withVersions = false,
  onComplete,
}: {
  withVersions?: boolean
  onComplete?: (job: ContainerBuild) => Promise<void>
}) {
  const { app, reload } = useAppContext()
  const { refreshMarket } = useMarket()
  const source = app.buildSource
  const needsPath =
    source?.kind === CONTAINER_SOURCE.LOCAL && !source.root.startsWith("/")
  const [buildVersion, setBuildVersion] = useState<string>()
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState<{
    version: number
    draft: BuildDraft
    source: string
    action: string
  }>()
  const sourceButton = useRef<HTMLButtonElement>(null)
  const configureButton = useRef<HTMLButtonElement>(null)
  const pipeline = useRef<HTMLDivElement>(null)
  const [checked, setChecked] = useState<{
    version: number
    revision: string
  }>()
  const [pending, setPending] = useState<SourceAction>()
  const [error, setError] = useState<{
    operation: SourceAction
    message: string
  }>()
  const {
    data,
    loading,
    reload: refresh,
    error: loadError,
    replace,
  } = useResource((signal) => subAppsApi.builds(app.id, signal), [app.id])
  const latest = data?.[0]
  const running = latest && !latest.finishedAt
  const observed = useRef("")
  const [tracked, setTracked] = useState<string>()
  const revision = checked?.version === app.version ? checked.revision : ""
  const awaiting =
    latest?.phase === BUILD_PHASE.READY || latest?.phase === BUILD_PHASE.REVIEW
  const activeRelease =
    awaiting && !!latest.releaseId && latest.releaseId === app.liveReleaseId
  const blocked =
    !!running ||
    !!pending ||
    loading ||
    !!loadError ||
    error?.operation === SOURCE_ACTION.BUILD
  const image = source?.kind === CONTAINER_SOURCE.IMAGE
  const canConfigure = source && !needsPath
  useEffect(() => {
    if (!latest) return
    if (running) {
      observed.current = latest.id
      if (loading || loadError) return
      const timer = window.setTimeout(() => {
        // Keep the console readable after completion only for builds watched on this page.
        setTracked(latest.id)
        void refresh()
      }, 1000)
      return () => window.clearTimeout(timer)
    }
    if (observed.current === latest.id) {
      observed.current = ""
      void Promise.all([reload(), refreshMarket(), onComplete?.(latest)])
    }
  }, [
    running,
    latest,
    refresh,
    reload,
    refreshMarket,
    onComplete,
    loading,
    loadError,
  ])
  /** 回到来源区后，把焦点交回触发按钮或新任务的进度。 */
  function closePreview(job?: ContainerBuild) {
    setPreview(undefined)
    if (job) {
      observed.current = job.id
      setTracked(job.id)
      replace([job, ...(data ?? []).slice(0, 9)])
      setChecked(undefined)
    }
    requestAnimationFrame(() => {
      const target = job ? pipeline.current : configureButton.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: "nearest" })
    })
  }

  /** 检查与配置均只读，只有单独构建可从来源区直接提交。 */
  async function run(operation: SourceAction) {
    setPending(operation)
    setError(undefined)
    try {
      if (operation === SOURCE_ACTION.CHECK) {
        const result = await subAppsApi.checkSource(app.id, app.version)
        setChecked({ version: app.version, revision: result.revision })
      } else if (operation === SOURCE_ACTION.CONFIGURE && source) {
        const draft = await subAppsApi.buildDraft(app.id, app.version)
        if (revision && draft.revision !== revision)
          throw new Error("来源在检查后发生变化。重试将读取最新版本的配置。")
        setPreview({
          version: app.version,
          draft,
          source: sourceLocation(source),
          action: image ? "拉取并部署" : "构建并部署",
        })
      } else if (operation === SOURCE_ACTION.BUILD && buildVersion) {
        closePreview(
          await subAppsApi.startContainerBuild(
            app.id,
            app.version,
            revision,
            buildVersion
          )
        )
      }
    } catch (cause) {
      setChecked(undefined)
      setError({
        operation,
        message: cause instanceof Error ? cause.message : "操作失败，请重试",
      })
    } finally {
      if (operation === SOURCE_ACTION.BUILD) setBuildVersion(undefined)
      setPending(undefined)
    }
  }

  if (preview)
    return <WizardBody build={{ ...preview, onClose: closePreview }} />

  const failed = latest?.phase === BUILD_PHASE.FAILED
  const unchanged = latest?.phase === BUILD_PHASE.UNCHANGED
  const location = source && sourceLocation(source)
  const showPipeline = running || failed || (latest && tracked === latest.id)
  const needsAttention = showPipeline || (awaiting && !activeRelease)
  return (
    <SourceCard
      summary={
        <>
          {canConfigure ? (
            <CardTitle className="flex min-w-0 items-center gap-2">
              <SourceIcon kind={source.kind} className="size-4 shrink-0" />
              <span className="shrink-0">{sourceLabels[source.kind]}</span>
              <Popover>
                <PopoverTrigger
                  type="button"
                  openOnHover
                  aria-label={`查看完整来源 ${location}`}
                  className="min-w-0 truncate text-sm font-normal text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {sourceLocation(source, true)}
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="max-w-[calc(100vw-2rem)] font-mono text-xs wrap-anywhere"
                >
                  {location}
                </PopoverContent>
              </Popover>
              <span role="status" className="inline-flex shrink-0 empty:hidden">
                {revision && (
                  <span className="inline-flex motion-safe:animate-in motion-safe:duration-200 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)] motion-safe:fade-in-0">
                    <SourceCheckResult
                      revision={revision}
                      liveRevision={app.liveRevision}
                    />
                  </span>
                )}
              </span>
            </CardTitle>
          ) : (
            <>
              <CardTitle>
                {needsPath ? "选择源码目录" : "选择部署来源"}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {needsPath
                  ? "旧配置只保存了相对路径。请重新选择源码目录。"
                  : "连接 Git 仓库、Docker 镜像或本地源码，保存后即可配置新版本。"}
              </p>
            </>
          )}
          {withVersions && !latest && app.lastDeployment && (
            <DeploymentHistoryLink deployment={app.lastDeployment} />
          )}
          {latest && (
            <div
              ref={pipeline}
              tabIndex={-1}
              aria-label="构建结果"
              role="region"
              className="flex min-w-0"
            >
              <BuildHistory jobs={data}>
                <span role="status" className="inline-flex">
                  <Badge
                    variant={
                      running || (awaiting && !activeRelease)
                        ? "info-light"
                        : failed
                          ? "destructive-light"
                          : unchanged
                            ? "outline"
                            : "success-light"
                    }
                  >
                    {activeRelease ? "已发布" : buildPhaseLabel(latest)}
                  </Badge>
                </span>
              </BuildHistory>
            </div>
          )}
        </>
      }
      actions={
        canConfigure ? (
          <ReleaseActions
            menuRef={sourceButton}
            disabled={blocked}
            allowUpload
            primary={
              <Button
                type="button"
                size="sm"
                disabled={blocked}
                ref={configureButton}
                onClick={() => void run(SOURCE_ACTION.CONFIGURE)}
              >
                {pending ? (
                  <>
                    <Spinner
                      aria-hidden
                      className="motion-reduce:animate-none"
                    />
                    {pending === SOURCE_ACTION.CONFIGURE
                      ? "读取配置中…"
                      : pending === SOURCE_ACTION.CHECK
                        ? "检查中…"
                        : "提交中…"}
                  </>
                ) : (
                  "配置新版本"
                )}
              </Button>
            }
          >
            <DropdownMenuItem onClick={() => void run(SOURCE_ACTION.CHECK)}>
              <RefreshCwIcon aria-hidden />
              检查来源更新
            </DropdownMenuItem>
            <DropdownMenuItem
              aria-haspopup="dialog"
              onClick={() => setEditing(true)}
            >
              <Settings2Icon aria-hidden />
              修改来源
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              aria-haspopup="dialog"
              onClick={() => setBuildVersion(app.nextReleaseVersion)}
            >
              <PackageIcon aria-hidden />
              {image ? "仅拉取镜像，不部署" : "仅构建版本，不部署"}
            </DropdownMenuItem>
          </ReleaseActions>
        ) : (
          <ReleaseActions
            allowUpload
            disabled={blocked}
            primary={
              <Button
                ref={sourceButton}
                type="button"
                size="sm"
                aria-haspopup="dialog"
                disabled={blocked}
                onClick={() => setEditing(true)}
              >
                <Settings2Icon aria-hidden data-icon="inline-start" />
                {needsPath ? "选择源码目录" : "设置来源"}
              </Button>
            }
          />
        )
      }
    >
      <ReleaseVersionDialog
        title={image ? "仅拉取镜像" : "仅构建版本"}
        action={image ? "拉取镜像" : "开始构建"}
        version={buildVersion}
        onChange={setBuildVersion}
        busy={!!pending}
        finalFocus={sourceButton}
        onSubmit={() => void run(SOURCE_ACTION.BUILD)}
      />
      <Dialog
        open={editing}
        onOpenChange={(open) => {
          if (!saving) setEditing(open)
        }}
      >
        <DialogContent
          className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col sm:max-w-lg"
          showCloseButton={!saving}
          finalFocus={sourceButton}
        >
          <BuildSourceForm
            saving={saving}
            setSaving={setSaving}
            onSaved={() => {
              setChecked(undefined)
              setEditing(false)
              setError(undefined)
            }}
          />
        </DialogContent>
      </Dialog>
      {(loadError || error || (!data && loading) || needsAttention) && (
        <CardFooter className="flex-col items-stretch gap-3">
          {loadError && (
            <RegionError message={loadError} onRetry={() => void refresh()} />
          )}
          {error &&
            (error.operation === SOURCE_ACTION.BUILD ? (
              // 请求可能已到达节点，先同步构建记录，避免在网络中断时重复提交。
              <Alert variant="destructive">
                <AlertDescription>{error.message}</AlertDescription>
                <AlertAction>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loading}
                    onClick={() => {
                      setError(undefined)
                      void refresh()
                    }}
                  >
                    刷新构建记录
                  </Button>
                </AlertAction>
              </Alert>
            ) : (
              <RegionError
                message={error.message}
                onRetry={() => void run(error.operation)}
              />
            ))}
          {!data && loading && (
            <div role="status" aria-label="正在读取构建记录">
              <Skeleton className="h-6 w-full" />
            </div>
          )}
          {latest && needsAttention && (
            <>
              <div
                role="status"
                className="flex min-w-0 flex-wrap items-center gap-2 text-sm empty:hidden"
              >
                {latest.message && !showPipeline && (
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    {latest.message}
                  </span>
                )}
                {failed &&
                  latest.steps.some(
                    (step) => step.phase === BUILD_PHASE.DEPLOYING
                  ) && (
                    <Button
                      size="sm"
                      variant="outline"
                      nativeButton={false}
                      render={
                        <Link
                          to={`/apps/${app.id}/versions?tab=${VERSION_TAB.HISTORY}`}
                        />
                      }
                    >
                      查看部署记录
                    </Button>
                  )}
                {/* 版本发布页在目标行继续，概览页没有版本列表才显示单独入口。 */}
                {!withVersions &&
                  latest.releaseId &&
                  awaiting &&
                  !activeRelease && (
                    <Button
                      size="sm"
                      variant="outline"
                      nativeButton={false}
                      render={
                        <Link
                          to={`/apps/${app.id}/configure/${latest.releaseId}`}
                        />
                      }
                    >
                      继续配置
                      <ArrowRightIcon aria-hidden />
                    </Button>
                  )}
              </div>
              {showPipeline && (
                <BuildPipeline
                  key={latest.id}
                  job={latest}
                  onDismiss={
                    !running && !failed
                      ? () => {
                          setTracked(undefined)
                          pipeline.current?.focus({ preventScroll: true })
                        }
                      : undefined
                  }
                />
              )}
            </>
          )}
        </CardFooter>
      )}
    </SourceCard>
  )
}
