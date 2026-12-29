import { useViewMotion } from "@workbench/ui/use-view-motion"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { useNavigate, useParams } from "react-router"
import {
  type LucideIcon,
  CheckIcon,
  ArrowRightIcon,
  RocketIcon,
  CopyIcon,
  InfoIcon,
  PencilIcon,
  BracesIcon,
  CpuIcon,
  ShieldCheckIcon,
  Settings2Icon,
  ArrowLeftIcon,
  CircleAlertIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  ResourceSlider,
  MEMORY_MARKS,
  CPU_MARKS,
  IDLE_MARKS,
} from "./resource-slider"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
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
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"

import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"

import { subAppsApi } from "../api/subapps-api"
import {
  DATABASE_URL,
  MAX_EGRESS_TARGETS,
  configTarget,
  databaseTarget,
  envIssues,
  initialForm,
  validTarget,
} from "../model/deploy-form"
import { ReleaseVersionField } from "./release-version-field"
import { manifestLabel } from "../model/format"
import { useMarket } from "../model/market"
import {
  releaseVersionPattern,
  DEPLOYMENT_STATUS,
  DEPLOY_STEP,
  VERSION_TAB,
  MARKET_PATH,
  type DeployStep,
  type BuildDraft,
  type ContainerBuild,
  type ConfigInput,
  type DeployDraft,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { PublishingProgress } from "./publication-pipeline"
import { useAppContext } from "./app-detail-layout"
import { PermissionScopes } from "./permission-scopes"
import { EnvFields } from "./env-fields"
import { RegionError } from "./region-error"

const STEP_TITLE: Record<DeployStep, string> = {
  [DEPLOY_STEP.ENV]: "环境变量",
  [DEPLOY_STEP.INFRA]: "资源配额",
  [DEPLOY_STEP.ACTIONS]: "应用权限",
  [DEPLOY_STEP.REVIEW]: "确认发布",
}
const RESOURCE_FIELDS = [
  {
    key: "memoryMiB",
    label: "内存",
    unit: "MiB",
    marks: MEMORY_MARKS,
    step: 64,
    min: 64,
    max: 4096,
  },
  {
    key: "cpuMilli",
    label: "CPU",
    unit: "毫核",
    marks: CPU_MARKS,
    step: 100,
    min: 100,
    max: 4000,
  },
  {
    key: "idleMinutes",
    label: "空闲休眠",
    unit: "分钟",
    marks: IDLE_MARKS,
    step: 5,
    min: 0,
    max: 1440,
  },
] as const

/** 展开内容与标题文字、摘要对齐，收起时保留分区状态。 */
function ConfigSection({
  step,
  icon: Icon,
  summary,
  invalid,
  children,
}: {
  step: DeployStep
  icon: LucideIcon
  summary: string
  invalid?: boolean
  children: ReactNode
}) {
  return (
    <AccordionItem value={step} data-section={step}>
      <AccordionTrigger
        type="button"
        className="scroll-mt-4 items-center gap-2 hover:no-underline"
      >
        <IconTile
          variant="outline"
          size="sm"
          aria-hidden="true"
          className="hidden @lg/editor:inline-flex"
        >
          <Icon />
        </IconTile>
        <span className="shrink-0">{STEP_TITLE[step]}</span>
        <span
          className={
            "min-w-0 flex-1 text-right text-xs font-normal " +
            (invalid ? "text-destructive" : "text-muted-foreground")
          }
        >
          {summary}
        </span>
      </AccordionTrigger>
      <AccordionContent className="motion-reduce:animate-none">
        {/* 留出触发器边框、两侧图标和间距，子表单按剩余宽度排版。 */}
        <div className="@container/editor mx-px flex min-w-0 flex-col gap-4 pt-1 pr-6 pb-2 @lg/editor:pl-10">
          {children}
        </div>
      </AccordionContent>
    </AccordionItem>
  )
}

/** 缩短长摘要显示，保留首尾字符便于核对。 */
function formatDigest(value: string): string {
  if (value.length <= 24) return value
  return `${value.slice(0, 14)}…${value.slice(-8)}`
}

/** 来源检查与部署核对共用缩略标识，复制时保留完整值。 */
export function CopyableDigest({
  label,
  value,
}: {
  label: string
  value: string
}) {
  const [copied, setCopied] = useState(false)

  /** 复制完整摘要并给出反馈。 */
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      toast.success(`已复制${label}`)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("复制失败")
    }
  }

  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <span
        title={value}
        className="min-w-0 truncate font-mono text-xs text-foreground"
      >
        {formatDigest(value)}
      </span>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={`复制${label}`}
        onClick={() => void copy()}
      >
        {copied ? (
          <CheckIcon aria-hidden="true" />
        ) : (
          <CopyIcon aria-hidden="true" />
        )}
      </Button>
    </div>
  )
}

/** 加载选中制品的配置草稿，切换版本会丢弃上一个版本的临时输入。 */
export function DeployWizard() {
  const { app } = useAppContext()
  const { releaseId = "" } = useParams()
  const {
    data: draft,
    error,
    reload,
  } = useResource(
    (signal) => subAppsApi.draft(app.id, releaseId, signal),
    [app.id, releaseId]
  )

  if (error)
    return <RegionError message={error} onRetry={() => void reload()} />
  if (!draft)
    return (
      <div
        role="status"
        aria-label="加载部署配置"
        className="grid w-full min-w-0 gap-4"
      >
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    )
  return <WizardBody key={draft.release.id} draft={draft} />
}

type WizardProps =
  | { draft: DeployDraft; build?: never }
  | {
      draft?: never
      build: {
        draft: BuildDraft
        version: number
        source: string
        action: string
        onClose: (job?: ContainerBuild) => void
      }
    }

/** 源码和制品共用变量继承与核对流程，只在最终确认时提交配置。 */
export function WizardBody(props: WizardProps) {
  const { build } = props
  const draft = build ? build.draft : props.draft
  const release = props.draft?.release
  const { app, reload } = useAppContext()
  const { refreshMarket } = useMarket()
  const navigate = useNavigate()
  const { base } = draft
  const { manifest, current: reusable } = configTarget(draft)
  const [version, setVersion] = useState(app.nextReleaseVersion)
  const targetLabel = build ? version : props.draft.release.version
  const { web, api } = manifest.components
  const [expanded, setExpanded] = useState<DeployStep[]>([DEPLOY_STEP.ENV])
  const [review, setReview] = useState(false)
  const stepContent = useViewMotion(review ? "review" : "configure")
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const editor = useRef<HTMLDivElement>(null)
  // 旧制品可声明独立于数据库的固定目标，只能由用户逐项选择。
  const fixedHosts = reusable ? [] : (manifest.egress ?? [])
  const hasScopes = Boolean(manifest.scopes?.length)
  const hasPermissions = hasScopes || fixedHosts.length > 0
  const heading = useRef<HTMLHeadingElement>(null)
  const configuring = !!build
  useEffect(() => {
    if (configuring) {
      heading.current?.focus({ preventScroll: true })
      editor.current?.scrollIntoView({ block: "start" })
    }
  }, [configuring])
  const [publishing, setPublishing] = useState(false)
  const [publishingConfig, setPublishingConfig] = useState<number>()
  const [initial] = useState(() => initialForm(draft))
  const [form, setForm] = useState<ConfigInput>(initial)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const { keyErrors, missing } = envIssues(form.env, manifest)
  const database = manifest.deploymentEgress
    ? form.env.find((item) => item.key === DATABASE_URL)
    : undefined
  const detected = database?.value ? databaseTarget(database.value) : undefined
  const customDatabase =
    (!!database?.value && detected === undefined) ||
    (database?.keep && !initial.egress[0])
  // 数据库占首项。其余目标保留编辑时的空行，仅在校验和提交时规范化。
  const hasDatabase = !!(database?.keep || database?.value)
  const databaseHost = detected ?? (hasDatabase ? form.egress[0] : undefined)
  const savedTargets = form.egress.slice(hasDatabase ? 1 : 0)
  const targets = manifest.deploymentEgress
    ? [
        ...(databaseHost ? [databaseHost] : []),
        ...savedTargets
          .map((target) => target.trim().toLowerCase())
          .filter(Boolean),
      ]
    : form.egress
  const targetError = !manifest.deploymentEgress
    ? undefined
    : targets.length > MAX_EGRESS_TARGETS
      ? "网络目标不能超过 " + MAX_EGRESS_TARGETS + " 个"
      : new Set(targets).size !== targets.length
        ? "请删除重复的网络目标"
        : targets.some((target) => !validTarget(target))
          ? "请填写有效的主机和端口，每行一个"
          : undefined
  const databaseError =
    detected === ""
      ? "数据库地址无效"
      : customDatabase && !validTarget(form.egress[0] ?? "")
        ? "请填写数据库主机和端口"
        : undefined
  const incomplete =
    keyErrors.size > 0 || missing.length > 0 || !!databaseError || !!targetError

  const resourceFields = RESOURCE_FIELDS.map((field) => {
    const value = form.resources[field.key]
    return {
      ...field,
      value,
      invalid:
        value !== undefined &&
        (!Number.isInteger(value) || value < field.min || value > field.max),
    }
  })
  const resourceInvalid = !!api && resourceFields.some((field) => field.invalid)
  const idleMinutes =
    form.resources.idleMinutes ?? draft.defaults.idleMinutes ?? 0

  // 只有运行中的同一制品且仅改了权限范围时，才可沿用实例。核对时再比较完整表单。
  const changedScopes = review
    ? manifest.scopes?.filter(
        ({ name }) =>
          form.scopes.includes(name) !== initial.scopes.includes(name)
      )
    : undefined
  const permissionsOnly =
    !!changedScopes?.length &&
    props.draft &&
    props.draft.liveDeploymentId !== "0" &&
    reusable?.live &&
    JSON.stringify({ ...form, scopes: initial.scopes }) ===
      JSON.stringify(initial)

  const submitLabel = permissionsOnly
    ? "仅更新权限"
    : (build?.action ?? "保存并发布")
  const busyLabel = permissionsOnly ? "更新中…" : build ? "提交中…" : "发布中…"

  const filled = form.env.filter((item) => item.keep || item.value).length
  const memory = form.resources.memoryMiB ?? draft.defaults.memoryMiB
  const cpu = form.resources.cpuMilli ?? draft.defaults.cpuMilli
  const issue = incomplete
    ? DEPLOY_STEP.ENV
    : resourceInvalid
      ? DEPLOY_STEP.INFRA
      : null
  const envSummary = incomplete
    ? keyErrors.size
      ? "请检查变量名"
      : (databaseError ?? targetError ?? missing.length + " 项必填未填")
    : form.env.length
      ? filled + " / " + form.env.length + " 已填"
      : "未添加"
  const quotaSummary = resourceInvalid
    ? "配额超出范围"
    : memory +
      " MiB · " +
      cpu +
      " 毫核 · " +
      (idleMinutes ? idleMinutes + " 分钟休眠" : "不休眠")
  const grants = [
    manifest.scopes?.length &&
      form.scopes.length + " / " + manifest.scopes.length + " 项权限",
    fixedHosts.length &&
      form.egress.length + " / " + fixedHosts.length + " 个固定目标",
  ]
    .filter(Boolean)
    .join(" · ")

  /** 从核对页返回指定分区，校验失败时直接聚焦首个需要处理的输入框。 */
  function jumpToStep(step: DeployStep) {
    setMessage("")
    setReview(false)
    setExpanded([step])
    // 等待折叠区挂载后再查找控件，避免焦点落回已卸载的核对按钮。
    requestAnimationFrame(() => {
      const section = editor.current?.querySelector<HTMLElement>(
        '[data-section="' + step + '"]'
      )
      const invalid = section?.querySelector<
        HTMLInputElement | HTMLTextAreaElement
      >(
        'input[aria-invalid="true"],input:invalid,textarea[aria-invalid="true"]'
      )
      const target =
        invalid ??
        section?.querySelector<HTMLButtonElement>(
          '[data-slot="accordion-trigger"]'
        )
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: invalid ? "center" : "start" })
    })
  }

  /** 先定位无效配置，校验通过后展示部署摘要。 */
  function reviewConfig() {
    if (issue) {
      jumpToStep(issue)
      return
    }
    setMessage("")
    setReview(true)
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true })
      editor.current?.scrollIntoView({ block: "start" })
    })
  }

  /** 切换或恢复数据库连接串时沿用快照中其余服务的授权。 */
  function replaceEnv(env: ConfigInput["env"]) {
    const next = env.find((item) => item.key === DATABASE_URL)
    if (
      manifest.deploymentEgress &&
      (next?.keep !== database?.keep || next?.value !== database?.value)
    ) {
      const first = next?.keep
        ? [initial.egress[0] ?? ""]
        : next?.value
          ? [""]
          : []
      setForm({ ...form, env, egress: [...first, ...savedTargets] })
    } else {
      setForm({ ...form, env })
    }
  }

  /** 取消配置时返回原来的来源面板或制品列表。 */
  function discard() {
    if (build) build.onClose()
    else
      navigate(
        app.system && !app.liveRelease
          ? MARKET_PATH
          : "/apps/" + app.id + "/versions?tab=" + VERSION_TAB.RELEASES
      )
  }

  /** 按核对结果构建、更新线上权限或保存配置，失败时保留本次编辑。 */
  async function save(publish: boolean) {
    setBusy(true)
    setPublishing(publish)
    setMessage("")
    try {
      // 保存和源码构建共用核对页显示的目标列表。
      const input = { ...form, egress: targets }
      if (build) {
        const job = await subAppsApi.startContainerBuild(
          app.id,
          build.version,
          build.draft.revision,
          version,
          { baseId: base?.id ?? "0", config: input }
        )
        build.onClose(job)
        return
      }
      if (publish && permissionsOnly) {
        await subAppsApi.applyPermissions(
          app.id,
          props.draft.liveDeploymentId,
          reusable.id,
          form.scopes
        )
        toast.success("权限已生效")
        await refreshMarket()
        await reload()
        navigate(`/apps/${app.id}/versions?tab=${VERSION_TAB.HISTORY}`)
        return
      }
      const { release } = props.draft
      const config = await subAppsApi.saveConfig(
        app.id,
        release.id,
        base?.id ?? "0",
        input
      )
      if (publish) {
        try {
          setPublishingConfig(config.number)
          const result = await subAppsApi.publish(app.id, {
            configId: config.id,
          })
          if (result.status === DEPLOYMENT_STATUS.LIVE)
            toast.success("已发布 " + release.version)
          else toast.error(result.error || "发布未完成，请查看部署记录")
        } catch (cause) {
          toast.error(
            cause instanceof Error
              ? cause.message
              : "配置已保存，请查看部署记录"
          )
        } finally {
          await refreshMarket()
        }
      } else toast.success("已保存配置")
      await reload()
      navigate(
        "/apps/" +
          app.id +
          "/versions?tab=" +
          (publish ? VERSION_TAB.HISTORY : VERSION_TAB.CONFIGS) +
          (publish ? "" : "&config=" + config.id)
      )
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败，请重试")
    } finally {
      setPublishingConfig(undefined)
      setPublishing(false)
      setBusy(false)
    }
  }

  const parameters = (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="版本与运行参数"
            title="版本与运行参数"
          />
        }
      >
        <Settings2Icon aria-hidden="true" />
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogTitle>版本与运行参数</DialogTitle>
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-sm">
          <dt className="text-muted-foreground">当前版本</dt>
          <dd>{app.liveVersion || "首次部署"}</dd>
          <dt className="text-muted-foreground">目标版本</dt>
          <dd className="wrap-anywhere">{targetLabel}</dd>
          {build && (
            <>
              <dt className="text-muted-foreground">部署来源</dt>
              <dd className="wrap-anywhere">{build.source}</dd>
              <dt className="text-muted-foreground">来源标识</dt>
              <dd>
                <CopyableDigest label="来源标识" value={build.draft.revision} />
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">应用类型</dt>
          <dd>{manifestLabel(manifest)}</dd>
          {manifest.navigation && (
            <>
              <dt className="text-muted-foreground">菜单路径</dt>
              <dd className="font-mono text-xs wrap-anywhere">
                {manifest.navigation.path}
              </dd>
            </>
          )}
          {release && (
            <>
              <dt className="text-muted-foreground">版本摘要</dt>
              <dd className="min-w-0">
                <CopyableDigest label="版本摘要" value={release.digest} />
              </dd>
            </>
          )}
          {web && (
            <>
              <dt className="text-muted-foreground">页面入口</dt>
              <dd className="font-mono text-xs wrap-anywhere">
                {web.root}/{web.entry}
              </dd>
              <dt className="text-muted-foreground">前端回退</dt>
              <dd>{web.spaFallback ? "开启" : "关闭"}</dd>
              {release?.webDigest && (
                <>
                  <dt className="text-muted-foreground">静态摘要</dt>
                  <dd className="min-w-0">
                    <CopyableDigest
                      label="静态摘要"
                      value={release.webDigest}
                    />
                  </dd>
                </>
              )}
            </>
          )}
          {api && (
            <>
              <dt className="text-muted-foreground">服务路径</dt>
              <dd>
                {web ? "/api 及其子路径" : "全部业务路径"} · 端口 {api.port}
              </dd>
              <dt className="text-muted-foreground">健康检查</dt>
              <dd className="font-mono text-xs wrap-anywhere">
                {api.healthCheckPath}
              </dd>
              {release?.platform && (
                <>
                  <dt className="text-muted-foreground">运行架构</dt>
                  <dd className="font-mono text-xs">{release.platform}</dd>
                </>
              )}
              {api.image && (
                <>
                  <dt className="text-muted-foreground">镜像</dt>
                  <dd className="min-w-0">
                    <CopyableDigest label="镜像地址" value={api.image} />
                  </dd>
                </>
              )}
              {release?.imageDigest && (
                <>
                  <dt className="text-muted-foreground">镜像摘要</dt>
                  <dd className="min-w-0">
                    <CopyableDigest
                      label="镜像摘要"
                      value={release.imageDigest}
                    />
                  </dd>
                </>
              )}
              {release?.indexDigest && (
                <>
                  <dt className="text-muted-foreground">索引摘要</dt>
                  <dd className="min-w-0">
                    <CopyableDigest
                      label="索引摘要"
                      value={release.indexDigest}
                    />
                  </dd>
                </>
              )}
            </>
          )}
        </dl>
      </DialogContent>
    </Dialog>
  )

  return (
    <div
      ref={editor}
      className="@container/editor flex w-full min-w-0 scroll-mt-6 flex-col gap-4 tabular-nums [&_button]:scroll-mb-4 [&_input]:scroll-mb-4"
    >
      {draft.runtimeIssue && (
        <Alert variant="warning" role="status">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>{draft.runtimeIssue}</AlertDescription>
        </Alert>
      )}

      <Card className="min-w-0">
        <CardHeader className="flex items-center gap-2 border-b">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <CardTitle>
              <h1 ref={heading} tabIndex={-1} className="focus:outline-none">
                {review ? (
                  permissionsOnly ? (
                    "核对权限"
                  ) : build ? (
                    "确认部署"
                  ) : (
                    STEP_TITLE[DEPLOY_STEP.REVIEW]
                  )
                ) : (
                  <>
                    <span className="sr-only">部署配置 · </span>
                    {manifestLabel(manifest)}
                  </>
                )}
              </h1>
            </CardTitle>
            {review ? (
              <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs wrap-anywhere text-muted-foreground">
                {release?.live ? (
                  `当前版本 ${targetLabel}`
                ) : (
                  <>
                    {app.liveVersion ? "线上 " + app.liveVersion : "首次部署"}
                    <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                    <code className="text-foreground">{targetLabel}</code>
                  </>
                )}
              </span>
            ) : (
              <>
                {release && (
                  <span className="font-mono text-xs text-muted-foreground">
                    {targetLabel}
                  </span>
                )}
                <Badge variant="outline">
                  {base
                    ? build && !reusable
                      ? "重新配置"
                      : base.live
                        ? "沿用线上配置"
                        : "基于未上线配置"
                    : "首次配置"}
                </Badge>
                <span
                  title={build?.source ?? app.url}
                  className="ml-auto max-w-full truncate text-xs text-muted-foreground [direction:rtl] @lg/editor:max-w-[55%]"
                >
                  <bdi>{build?.source || app.url || app.slug}</bdi>
                </span>
              </>
            )}
          </div>
          {parameters}
        </CardHeader>
        {!review ? (
          <CardContent ref={stepContent}>
            {build && (
              <div className="max-w-xs pb-3">
                <ReleaseVersionField
                  value={version}
                  onChange={setVersion}
                  disabled={busy}
                />
              </div>
            )}
            <Accordion
              multiple
              disabled={busy}
              value={expanded}
              onValueChange={setExpanded}
            >
              <ConfigSection
                step={DEPLOY_STEP.ENV}
                icon={BracesIcon}
                summary={envSummary}
                invalid={incomplete}
              >
                <EnvFields
                  manifest={manifest}
                  initial={initial.env}
                  values={form.env}
                  keyErrors={keyErrors}
                  busy={busy}
                  setBusy={setBusy}
                  setMessage={setMessage}
                  databaseError={detected === "" ? "数据库地址无效" : undefined}
                  firstMissing={missing[0]}
                  onChange={replaceEnv}
                />
                {customDatabase && (
                  <Field data-invalid={!!databaseError}>
                    <FieldLabel htmlFor="database-host">
                      数据库主机和端口
                    </FieldLabel>
                    <Input
                      id="database-host"
                      value={form.egress[0] ?? ""}
                      autoComplete="off"
                      required
                      disabled={busy}
                      placeholder="db.example.com:5432"
                      aria-invalid={!!databaseError}
                      onChange={(event) => {
                        const host = event.target.value.trim().toLowerCase()
                        setForm({ ...form, egress: [host, ...savedTargets] })
                      }}
                    />
                  </Field>
                )}
                {manifest.deploymentEgress && (
                  <Field data-invalid={!!targetError}>
                    <FieldLabel htmlFor="service-targets">
                      其他服务的主机和端口（选填）
                    </FieldLabel>
                    <Textarea
                      id="service-targets"
                      rows={2}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={busy}
                      placeholder={
                        "cache.example.com:6379\nevents.example.com:4222"
                      }
                      aria-invalid={!!targetError}
                      aria-describedby="targets-help"
                      value={savedTargets.join("\n")}
                      onChange={(event) => {
                        const lines = event.target.value.split("\n")
                        setForm({
                          ...form,
                          egress: hasDatabase
                            ? [form.egress[0] ?? "", ...lines]
                            : lines,
                        })
                      }}
                    />
                    <span
                      id="targets-help"
                      className="text-xs text-muted-foreground"
                    >
                      {targetError ??
                        "每行一个 TCP 目标。连接串和凭据请填在环境变量中。"}
                    </span>
                  </Field>
                )}
                {message && (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription>{message}</AlertDescription>
                  </Alert>
                )}
              </ConfigSection>
              {api && (
                <ConfigSection
                  step={DEPLOY_STEP.INFRA}
                  icon={CpuIcon}
                  summary={quotaSummary}
                  invalid={resourceInvalid}
                >
                  <div className="flex flex-col gap-6">
                    {resourceFields.map(
                      ({
                        key,
                        label,
                        unit,
                        marks,
                        step,
                        min,
                        max,
                        value,
                        invalid,
                      }) => {
                        /** 数字输入和滑块共享实际配额，清空数字时回到平台默认值。 */
                        function update(next?: number) {
                          setForm({
                            ...form,
                            resources: { ...form.resources, [key]: next },
                          })
                        }
                        const effective = value ?? draft.defaults[key] ?? 0
                        return (
                          <Field key={key} data-invalid={invalid || undefined}>
                            <div className="flex items-center justify-between gap-3">
                              <FieldLabel htmlFor={key}>{label}</FieldLabel>
                              <div className="flex items-center gap-2">
                                <Input
                                  id={key}
                                  type="number"
                                  min={min}
                                  max={max}
                                  step={1}
                                  className="w-28 text-right"
                                  aria-invalid={invalid || undefined}
                                  aria-describedby={
                                    invalid ? key + "-range" : undefined
                                  }
                                  placeholder={
                                    "默认 " + (draft.defaults[key] ?? 0)
                                  }
                                  value={value ?? ""}
                                  disabled={busy}
                                  onChange={(event) =>
                                    update(
                                      event.target.value === ""
                                        ? undefined
                                        : Number(event.target.value)
                                    )
                                  }
                                />
                                <span className="w-8 text-xs text-muted-foreground">
                                  {unit}
                                </span>
                              </div>
                            </div>
                            <ResourceSlider
                              marks={marks}
                              value={effective}
                              step={step}
                              label={"调整" + label}
                              unit={unit}
                              disabled={busy}
                              onChange={update}
                            />
                            {invalid && (
                              <span
                                role="alert"
                                id={key + "-range"}
                                className="text-xs text-destructive"
                              >
                                请输入 {min}–{max} 之间的整数
                              </span>
                            )}
                          </Field>
                        )
                      }
                    )}
                  </div>
                </ConfigSection>
              )}
              {hasPermissions && (
                <ConfigSection
                  step={DEPLOY_STEP.ACTIONS}
                  icon={ShieldCheckIcon}
                  summary={grants}
                >
                  {fixedHosts.map((host) => (
                    <Label key={host} className="cursor-pointer wrap-anywhere">
                      <Checkbox
                        checked={form.egress.includes(host)}
                        disabled={busy}
                        onCheckedChange={(checked) =>
                          setForm({
                            ...form,
                            egress: checked
                              ? [...form.egress, host]
                              : form.egress.filter((value) => value !== host),
                          })
                        }
                      />
                      访问 <span className="font-mono">{host}</span>
                    </Label>
                  ))}
                  {hasScopes && (
                    <PermissionScopes
                      manifest={manifest}
                      form={form}
                      busy={busy}
                      onChange={setForm}
                    />
                  )}
                </ConfigSection>
              )}
            </Accordion>
          </CardContent>
        ) : (
          <CardContent ref={stepContent}>
            <div className="flex flex-col divide-y text-sm">
              <div className="flex flex-col gap-1 pb-3">
                <strong className="font-medium">
                  {manifestLabel(manifest)} · {app.name}
                </strong>
                <span className="wrap-anywhere text-muted-foreground">
                  {app.url || app.slug}
                </span>
              </div>
              {!permissionsOnly && form.env.length ? (
                <div className="flex items-start justify-between gap-4 py-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      环境变量
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {form.env.map((item) => (
                        <Badge
                          key={item.key}
                          variant="outline"
                          className="max-w-full wrap-anywhere whitespace-normal"
                        >
                          {item.key}
                          {item.keep
                            ? "（沿用）"
                            : item.value
                              ? "（已填）"
                              : "（未填）"}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={"修改" + STEP_TITLE[DEPLOY_STEP.ENV]}
                    onClick={() => jumpToStep(DEPLOY_STEP.ENV)}
                  >
                    <PencilIcon aria-hidden="true" />
                    修改
                  </Button>
                </div>
              ) : null}

              {!permissionsOnly &&
                manifest.deploymentEgress &&
                targets.length > 0 && (
                  <div className="flex flex-col gap-1 py-3">
                    <span className="text-xs font-medium text-muted-foreground">
                      网络出口
                    </span>
                    <span className="wrap-anywhere">{targets.join("、")}</span>
                  </div>
                )}
              {!permissionsOnly && api && (
                <div className="flex items-start justify-between gap-4 py-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      资源配额
                    </span>
                    <p className="tabular-nums">
                      内存 {memory} MiB · CPU {cpu} 毫核 ·{" "}
                      {idleMinutes
                        ? "空闲 " + idleMinutes + " 分钟后休眠"
                        : "不自动休眠"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={"修改" + STEP_TITLE[DEPLOY_STEP.INFRA]}
                    onClick={() => jumpToStep(DEPLOY_STEP.INFRA)}
                  >
                    <PencilIcon aria-hidden="true" />
                    修改
                  </Button>
                </div>
              )}

              {hasPermissions && (
                <div className="flex items-start justify-between gap-4 py-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {permissionsOnly ? "权限变更" : "应用权限"}
                    </span>
                    <span className="font-medium">{grants} 已授权</span>
                    {!!manifest.scopes?.length && (
                      <ul className="grid gap-x-4 gap-y-1 @lg/editor:grid-cols-2 @2xl/editor:grid-cols-3">
                        {(permissionsOnly
                          ? changedScopes
                          : manifest.scopes.filter((scope) =>
                              form.scopes.includes(scope.name)
                            )
                        ).map((scope) => {
                          const enabled = form.scopes.includes(scope.name)
                          return (
                            <li
                              key={scope.name}
                              className="flex items-center gap-1.5 text-xs wrap-anywhere"
                            >
                              {permissionsOnly ? (
                                <Badge
                                  variant={
                                    enabled ? "success-light" : "warning-light"
                                  }
                                >
                                  {enabled ? "授权" : "撤销"}
                                </Badge>
                              ) : (
                                <CheckIcon
                                  className="size-4 shrink-0 text-success"
                                  aria-hidden="true"
                                />
                              )}
                              {scope.title}
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={"修改" + STEP_TITLE[DEPLOY_STEP.ACTIONS]}
                    onClick={() => jumpToStep(DEPLOY_STEP.ACTIONS)}
                  >
                    <PencilIcon aria-hidden="true" />
                    修改
                  </Button>
                </div>
              )}
            </div>
            {release && publishingConfig !== undefined && (
              <PublishingProgress
                appId={app.id}
                config={publishingConfig}
                release={release.version}
                previous={app.lastDeployment?.number ?? 0}
              />
            )}
          </CardContent>
        )}
        <CardFooter
          role="group"
          aria-label="部署操作"
          className="flex-col items-stretch gap-2 bg-transparent"
        >
          {review && message && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            {review ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => jumpToStep(expanded[0] ?? DEPLOY_STEP.ENV)}
              >
                <ArrowLeftIcon aria-hidden="true" />
                返回配置
              </Button>
            ) : issue ? (
              <div
                role="status"
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <CircleAlertIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-warning"
                />
                {issue === DEPLOY_STEP.ENV ? envSummary : quotaSummary}
              </div>
            ) : null}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {review ? (
                <>
                  {!build && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy || !!issue}
                      onClick={() => void save(false)}
                    >
                      {busy && !publishing ? "保存中…" : "仅保存"}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      busy ||
                      !!issue ||
                      (!permissionsOnly && !!draft.runtimeIssue)
                    }
                    onClick={() => void save(true)}
                  >
                    {publishing ? (
                      <Spinner />
                    ) : permissionsOnly ? (
                      <ShieldCheckIcon aria-hidden="true" />
                    ) : (
                      <RocketIcon aria-hidden="true" />
                    )}
                    {publishing ? busyLabel : submitLabel}
                  </Button>
                </>
              ) : (
                <>
                  {release?.live && form !== initial && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setForm(initial)
                        setMessage("")
                      }}
                    >
                      还原
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      // 编辑时不逐次序列化环境变量，离开时再确认是否有未保存的修改。
                      if (
                        (build && version !== app.nextReleaseVersion) ||
                        JSON.stringify(form) !== JSON.stringify(initial)
                      )
                        setConfirmDiscard(true)
                      else discard()
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      busy || (!!build && !releaseVersionPattern.test(version))
                    }
                    onClick={reviewConfig}
                  >
                    {issue ? (
                      <>
                        <CircleAlertIcon aria-hidden="true" />
                        检查{STEP_TITLE[issue]}
                      </>
                    ) : (
                      <>
                        核对部署
                        <ArrowRightIcon aria-hidden="true" />
                      </>
                    )}
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardFooter>
      </Card>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>放弃未保存的修改？</AlertDialogTitle>
            <AlertDialogDescription>
              退出后，本次编辑的部署配置将丢失。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">继续编辑</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant="destructive"
              onClick={discard}
            >
              放弃修改
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
