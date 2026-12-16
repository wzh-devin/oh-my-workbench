import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react"
import { useNavigate, useParams } from "react-router"
import { toast } from "sonner"
import {
  AlertTriangleIcon,
  CheckIcon,
  FileUpIcon,
  InfoIcon,
  PlusIcon,
  XIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from "@/components/reui/stepper"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"

import { subAppsApi } from "../api/subapps-api"
import {
  configChanges,
  effectOptions,
  initialForm,
  missingRequired,
  toConfigInput,
  type DeployForm,
  type EnvRow,
} from "../model/deploy-form"
import {
  manifestLabel,
  STAGE_LABEL,
  STEP_LABEL,
  STORAGE_LABEL,
  formatBytes,
} from "../model/format"
import {
  DEPLOYMENT_STATUS,
  ENV_STAGE,
  STEP_STATUS,
  STORAGE_KIND,
  SUB_APP_RUNTIME,
  type Deployment,
  type DeployDraft,
  type StorageKind,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { RegionError } from "./region-error"

const STEP = {
  ENV: "env",
  INFRA: "infra",
  ACTIONS: "actions",
  REVIEW: "review",
} as const
type StepId = (typeof STEP)[keyof typeof STEP]

const STEP_TITLE: Record<StepId, string> = {
  env: "环境变量",
  infra: "基础设施",
  actions: "权限",
  review: "检查并部署",
}

const MEMORY_OPTIONS = [128, 256, 512, 1024, 2048].map((v) => ({
  value: String(v),
  label: `${v} MiB`,
}))
const CPU_OPTIONS = [250, 500, 1000, 2000].map((v) => ({
  value: String(v),
  label: `${v / 1000} 核`,
}))
const IDLE_OPTIONS = [
  { value: "0", label: "从不休眠" },
  { value: "15", label: "空闲 15 分钟" },
  { value: "30", label: "空闲 30 分钟" },
  { value: "120", label: "空闲 2 小时" },
]
const HOST_PATTERN =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+:[0-9]{1,5}$/

/** 部署向导：按 release 的运行档与声明组织步骤，最后部署并展示每一步的结果。 */
export function DeployWizard() {
  const { app, reload: reloadApp } = useAppContext()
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
      <div className="flex flex-col gap-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  const { release } = draft
  if (release.manifest.components) {
    // v2 只检查已上传的制品，避免在旧版向导中继承上一版凭据或提交部署。
    const { web, api } = release.manifest.components
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            Release r{release.number} · {manifestLabel(release.manifest)}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-4">
          <Alert variant="info" role="status">
            <InfoIcon aria-hidden="true" />
            <AlertDescription>{draft.runtimeIssue}</AlertDescription>
          </Alert>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm wrap-anywhere">
            <dt className="text-muted-foreground">版本摘要</dt>
            <dd className="font-mono text-xs">{release.digest}</dd>
            {web && (
              <>
                <dt className="text-muted-foreground">页面入口</dt>
                <dd>
                  {web.root}/{web.entry}
                </dd>
                <dt className="text-muted-foreground">前端路由回退</dt>
                <dd>{web.spaFallback ? "开启" : "关闭"}</dd>
                <dt className="text-muted-foreground">静态摘要</dt>
                <dd className="font-mono text-xs">{release.webDigest}</dd>
              </>
            )}
            {api && (
              <>
                <dt className="text-muted-foreground">服务路径</dt>
                <dd>
                  {web ? "/api 及其子路径" : "全部业务路径"} · 端口 {api.port}
                </dd>
                <dt className="text-muted-foreground">健康检查</dt>
                <dd>{api.healthCheckPath}</dd>
                <dt className="text-muted-foreground">镜像</dt>
                <dd>
                  {api.image} · {release.platform}
                </dd>
                <dt className="text-muted-foreground">镜像摘要</dt>
                <dd className="font-mono text-xs">{release.imageDigest}</dd>
                {release.indexDigest && (
                  <>
                    <dt className="text-muted-foreground">索引摘要</dt>
                    <dd className="font-mono text-xs">{release.indexDigest}</dd>
                  </>
                )}
              </>
            )}
          </dl>
        </CardContent>
      </Card>
    )
  }
  return (
    <WizardBody key={draft.release.id} draft={draft} onDeployed={reloadApp} />
  )
}

/** 旧版包按运行档配置，只有最终状态为 live 时才提示上线。 */
function WizardBody({
  draft,
  onDeployed,
}: {
  draft: DeployDraft
  onDeployed: () => Promise<void>
}) {
  const { app } = useAppContext()
  const navigate = useNavigate()
  const { manifest } = draft.release
  const dynamic = manifest.runtime !== SUB_APP_RUNTIME.STATIC
  const steps = useMemo<StepId[]>(
    () => [
      STEP.ENV,
      ...(dynamic ? [STEP.INFRA] : []),
      ...((manifest.actions?.length ?? 0) > 0 ? [STEP.ACTIONS] : []),
      STEP.REVIEW,
    ],
    [dynamic, manifest.actions]
  )
  const [active, setActive] = useState(1)
  const [form, setForm] = useState<DeployForm>(() => initialForm(draft))
  const [deploying, setDeploying] = useState(false)
  const [result, setResult] = useState<Deployment | null>(null)
  const [dbTest, setDbTest] = useState<{ ok: boolean; message: string } | null>(
    null
  )
  const missing = missingRequired(form)
  const changes = configChanges(draft, form)
  const current = steps[active - 1]

  const update = (patch: Partial<DeployForm>) =>
    setForm((f) => ({ ...f, ...patch }))

  const deploy = async () => {
    setDeploying(true)
    setResult(null)
    try {
      const deployment = await subAppsApi.deploy(
        app.id,
        draft.release.id,
        toConfigInput(form)
      )
      setResult(deployment)
      if (deployment.status === DEPLOYMENT_STATUS.LIVE)
        toast.success(`部署 #${deployment.number} 已上线`)
      await onDeployed()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "部署失败")
    } finally {
      setDeploying(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Stepper
        value={active}
        onValueChange={setActive}
        indicators={{
          completed: <CheckIcon className="size-3.5" aria-hidden="true" />,
        }}
      >
        <StepperNav>
          {steps.map((id, index) => (
            <StepperItem
              key={id}
              step={index + 1}
              completed={index + 1 < active}
              className="relative flex-1"
            >
              <StepperTrigger className="flex grow items-center gap-2">
                <StepperIndicator>{index + 1}</StepperIndicator>
                <StepperTitle>{STEP_TITLE[id]}</StepperTitle>
              </StepperTrigger>
              {index < steps.length - 1 && (
                <StepperSeparator className="mx-2 grow" />
              )}
            </StepperItem>
          ))}
        </StepperNav>
      </Stepper>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="min-w-0 xl:col-span-2">
          <CardHeader>
            <CardTitle>{STEP_TITLE[current]}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            {current === STEP.ENV && (
              <EnvStep draft={draft} form={form} update={update} />
            )}
            {current === STEP.INFRA && (
              <InfraStep
                form={form}
                update={update}
                dbTest={dbTest}
                setDbTest={setDbTest}
              />
            )}
            {current === STEP.ACTIONS && (
              <ActionsStep draft={draft} form={form} update={update} />
            )}
            {current === STEP.REVIEW && (
              <ReviewStep
                draft={draft}
                form={form}
                missing={missing}
                dbTest={dbTest}
                result={result}
              />
            )}
          </CardContent>
          <CardFooter className="flex items-center gap-2 border-t">
            <Button
              type="button"
              variant="outline"
              disabled={active === 1}
              onClick={() => setActive(active - 1)}
            >
              上一步
            </Button>
            <span className="flex-1 text-xs text-muted-foreground">
              {draft.base
                ? `基于配置 v${draft.base.number}，有变化时部署生成新版本`
                : "部署时生成配置 v1"}
            </span>
            {current !== STEP.REVIEW ? (
              <Button type="button" onClick={() => setActive(active + 1)}>
                下一步
              </Button>
            ) : result?.status === DEPLOYMENT_STATUS.LIVE ? (
              <Button type="button" onClick={() => navigate(`/apps/${app.id}`)}>
                查看概览
              </Button>
            ) : (
              <Button
                type="button"
                disabled={
                  deploying || missing.length > 0 || !!draft.runtimeIssue
                }
                onClick={() => void deploy()}
              >
                {deploying ? "部署中…" : result ? "重新部署" : "确认部署"}
              </Button>
            )}
          </CardFooter>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Release r{draft.release.number}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">运行档</dt>
                <dd>{manifestLabel(manifest)}</dd>
                <dt className="text-muted-foreground">摘要</dt>
                <dd
                  className="truncate tabular-nums"
                  title={draft.release.digest}
                >
                  {draft.release.digest.slice(0, 16)}
                </dd>
                <dt className="text-muted-foreground">内容</dt>
                <dd className="tabular-nums">
                  {draft.release.fileCount} 个文件 ·{" "}
                  {formatBytes(draft.release.sizeBytes)}
                </dd>
                <dt className="text-muted-foreground">线上</dt>
                <dd className="tabular-nums">
                  {draft.release.live
                    ? "就是这个版本"
                    : draft.live
                      ? `r${draft.live.number}`
                      : "尚未部署"}
                </dd>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>配置变化</CardTitle>
            </CardHeader>
            <CardContent>
              {changes.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  与配置 v{draft.base?.number} 相同，将直接沿用
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-sm">
                  {changes.map((change) => (
                    <li key={change} className="font-mono text-xs">
                      {change}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {!dynamic && (
            <Alert variant="info">
              <InfoIcon aria-hidden="true" />
              <AlertDescription>
                静态应用的变量通过 /__omw/env.js 暴露为
                window.__OMW_ENV__，所有访问者都能看到。
              </AlertDescription>
            </Alert>
          )}
        </div>
      </div>
    </div>
  )
}

type StepProps = {
  draft: DeployDraft
  form: DeployForm
  update: (patch: Partial<DeployForm>) => void
}

/** 第一步：导入 .env、填写声明的变量，处理未声明的键。 */
function EnvStep({ draft, form, update }: StepProps) {
  const { app } = useAppContext()
  const dynamic = draft.release.manifest.runtime !== SUB_APP_RUNTIME.STATIC
  const fileInput = useRef<HTMLInputElement>(null)
  const [pasting, setPasting] = useState(false)
  const [text, setText] = useState("")
  const [undeclared, setUndeclared] = useState<
    { key: string; value: string }[]
  >([])
  const [importNote, setImportNote] = useState("")

  const setRow = (key: string, patch: Partial<EnvRow>) =>
    update({
      env: form.env.map((row) =>
        row.key === key ? { ...row, ...patch } : row
      ),
    })

  const importText = async (content: string, source: string) => {
    try {
      const pairs = await subAppsApi.parseEnv(app.id, content)
      const byKey = new Map(pairs.map((p) => [p.key, p.value]))
      let filled = 0
      const env = form.env.map((row) => {
        if (!byKey.has(row.key)) return row
        filled++
        const value = byKey.get(row.key) ?? ""
        byKey.delete(row.key)
        return { ...row, value, keep: false }
      })
      update({ env })
      setUndeclared([...byKey].map(([key, value]) => ({ key, value })))
      setImportNote(`已从 ${source} 填入 ${filled} 个值`)
      setPasting(false)
      setText("")
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "无法解析 .env")
    }
  }

  const pickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) await importText(await file.text(), file.name)
  }

  const keepUndeclared = (key: string, value: string, secret: boolean) => {
    setUndeclared((items) => items.filter((item) => item.key !== key))
    update({
      env: [
        ...form.env,
        {
          key,
          value,
          secret,
          stage: ENV_STAGE.RUNTIME,
          required: false,
          description: "",
          declared: false,
          keep: false,
          hasSaved: false,
        },
      ],
    })
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInput}
          type="file"
          accept=".env,text/plain"
          className="hidden"
          onChange={pickFile}
          aria-label="选择 .env 文件"
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => fileInput.current?.click()}
        >
          <FileUpIcon aria-hidden="true" />
          导入 .env 文件
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setPasting((v) => !v)}
        >
          粘贴 .env 文本
        </Button>
        {importNote && (
          <span className="text-xs text-muted-foreground">{importNote}</span>
        )}
      </div>
      {pasting && (
        <div className="flex flex-col gap-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            placeholder={"KEY=value\nOTHER_KEY=value"}
            aria-label=".env 内容"
            className="font-mono"
          />
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              disabled={!text.trim()}
              onClick={() => void importText(text, "粘贴的文本")}
            >
              导入
            </Button>
          </div>
        </div>
      )}

      {form.env.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          这个 release 没有声明变量，可以直接下一步。
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {form.env.map((row) => (
            <li
              key={row.key}
              className="grid grid-cols-1 gap-2 py-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:items-center md:gap-4"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <code className="text-sm font-medium">{row.key}</code>
                  <Badge variant="secondary">{STAGE_LABEL[row.stage]}</Badge>
                  {row.secret && <Badge variant="warning-light">secret</Badge>}
                  {row.required && <Badge variant="info-light">必填</Badge>}
                  {!row.declared && <Badge variant="secondary">未声明</Badge>}
                </div>
                {row.description && (
                  <span className="text-xs text-muted-foreground">
                    {row.description}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {row.keep ? (
                  <>
                    <Input
                      value="●●●●●●●●"
                      disabled
                      aria-label={`${row.key} 的值`}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setRow(row.key, { keep: false })}
                    >
                      更换
                    </Button>
                  </>
                ) : (
                  <>
                    <Input
                      type={row.secret ? "password" : "text"}
                      value={row.value}
                      onChange={(e) =>
                        setRow(row.key, { value: e.target.value })
                      }
                      aria-label={`${row.key} 的值`}
                      aria-invalid={
                        (row.required && !row.value.trim()) || undefined
                      }
                      autoComplete="off"
                      placeholder={row.required ? "必填" : "可留空"}
                    />
                    {row.hasSaved && row.secret && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setRow(row.key, { keep: true, value: "" })
                        }
                      >
                        沿用
                      </Button>
                    )}
                    {!row.declared && (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`移除 ${row.key}`}
                        onClick={() =>
                          update({
                            env: form.env.filter((r) => r.key !== row.key),
                          })
                        }
                      >
                        <XIcon aria-hidden="true" />
                      </Button>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {undeclared.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">.env 中未声明的键</span>
          {!dynamic && (
            <span className="text-xs text-muted-foreground">
              静态应用只读取 manifest 声明的构建期变量，这些键不会使用。
            </span>
          )}
          <ul className="flex flex-col divide-y">
            {undeclared.map((item) => (
              <li key={item.key} className="flex items-center gap-2 py-2">
                <code className="min-w-0 flex-1 truncate text-sm">
                  {item.key}
                </code>
                {dynamic && (
                  <>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        keepUndeclared(item.key, item.value, false)
                      }
                    >
                      作为运行期变量保留
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => keepUndeclared(item.key, item.value, true)}
                    >
                      作为 secret 保留
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    setUndeclared((items) =>
                      items.filter((i) => i.key !== item.key)
                    )
                  }
                >
                  {dynamic ? "丢弃" : "忽略"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

/** 第二步（仅后端运行档）：存储、出口与资源。 */
function InfraStep({
  form,
  update,
  dbTest,
  setDbTest,
}: Omit<StepProps, "draft"> & {
  dbTest: { ok: boolean; message: string } | null
  setDbTest: (value: { ok: boolean; message: string } | null) => void
}) {
  const { app } = useAppContext()
  const [host, setHost] = useState("")
  const [testing, setTesting] = useState(false)
  const hostValid = HOST_PATTERN.test(host.trim().toLowerCase())

  useEffect(
    () => setDbTest(null),
    [form.databaseUrl, form.keepDatabaseUrl, form.storageKind, setDbTest]
  )

  const test = async () => {
    setTesting(true)
    try {
      const result = await subAppsApi.testDatabase(app.id, {
        url: form.keepDatabaseUrl ? "" : form.databaseUrl.trim(),
        keepCurrent: form.keepDatabaseUrl,
      })
      setDbTest({
        ok: true,
        message: `连接成功 · PostgreSQL ${result.serverVersion} · ${result.latencyMs} ms`,
      })
    } catch (err: unknown) {
      setDbTest({
        ok: false,
        message: err instanceof Error ? err.message : "连接失败",
      })
    } finally {
      setTesting(false)
    }
  }

  const addHost = () => {
    const value = host.trim().toLowerCase()
    if (!hostValid || form.egress.includes(value)) return
    update({ egress: [...form.egress, value] })
    setHost("")
  }

  return (
    <>
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">存储</h3>
        <RadioGroup
          value={form.storageKind}
          onValueChange={(value) =>
            update({ storageKind: value as StorageKind })
          }
          className="grid grid-cols-1 gap-2 md:grid-cols-3"
        >
          {[STORAGE_KIND.SQLITE, STORAGE_KIND.POSTGRES, STORAGE_KIND.NONE].map(
            (kind) => (
              <FieldLabel key={kind} htmlFor={`storage-${kind}`}>
                <Field orientation="horizontal">
                  <RadioGroupItem value={kind} id={`storage-${kind}`} />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium">
                      {STORAGE_LABEL[kind]}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {kind === STORAGE_KIND.SQLITE
                        ? "平台保存数据卷并快照"
                        : kind === STORAGE_KIND.POSTGRES
                          ? "以 DATABASE_URL 注入"
                          : "应用不保存数据"}
                    </span>
                  </div>
                </Field>
              </FieldLabel>
            )
          )}
        </RadioGroup>
        {form.storageKind === STORAGE_KIND.POSTGRES && (
          <div className="flex flex-col gap-2">
            {form.savedDatabaseHost && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={form.keepDatabaseUrl}
                  onCheckedChange={(checked) =>
                    update({ keepDatabaseUrl: checked === true })
                  }
                />
                沿用当前地址（{form.savedDatabaseHost}）
              </label>
            )}
            {!form.keepDatabaseUrl && (
              <Field>
                <FieldLabel htmlFor="database-url">DATABASE_URL</FieldLabel>
                <Input
                  id="database-url"
                  type="password"
                  value={form.databaseUrl}
                  onChange={(e) => update({ databaseUrl: e.target.value })}
                  placeholder="postgres://用户:密码@主机:5432/库名"
                  autoComplete="off"
                />
                <FieldDescription>
                  地址加密保存，主机会自动加入出口白名单。自有数据库由你负责备份。
                </FieldDescription>
              </Field>
            )}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  testing || (!form.keepDatabaseUrl && !form.databaseUrl.trim())
                }
                onClick={() => void test()}
              >
                {testing ? "测试中…" : "测试连接"}
              </Button>
              {dbTest?.ok && (
                <Badge variant="success-light">{dbTest.message}</Badge>
              )}
            </div>
            {dbTest && !dbTest.ok && (
              <p role="alert" className="text-xs break-all text-destructive">
                {dbTest.message}
              </p>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">外网出口</h3>
        <div className="flex flex-wrap gap-1.5">
          {form.savedDatabaseHost &&
            form.storageKind === STORAGE_KIND.POSTGRES &&
            form.keepDatabaseUrl && (
              <Badge variant="secondary">
                {form.savedDatabaseHost} · 数据库
              </Badge>
            )}
          {form.egress.map((item) => (
            <Badge key={item} variant="outline">
              {item}
              <button
                type="button"
                className="rounded-full transition-colors hover:text-foreground"
                aria-label={`移除 ${item}`}
                onClick={() =>
                  update({ egress: form.egress.filter((h) => h !== item) })
                }
              >
                <XIcon aria-hidden="true" />
              </button>
            </Badge>
          ))}
          {form.egress.length === 0 && !form.keepDatabaseUrl && (
            <span className="text-sm text-muted-foreground">
              不允许访问外网
            </span>
          )}
        </div>
        <div className="flex max-w-md items-center gap-2">
          <Input
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                addHost()
              }
            }}
            placeholder="主机:端口，例如 api.example.com:443"
            aria-label="添加出口主机"
            aria-invalid={(host !== "" && !hostValid) || undefined}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!hostValid}
            onClick={addHost}
          >
            <PlusIcon aria-hidden="true" />
            添加
          </Button>
        </div>
        <span className="text-xs text-muted-foreground">
          回环、内网与平台内部地址始终拒绝。
        </span>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">资源</h3>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {(
            [
              { label: "内存", key: "memoryMiB", options: MEMORY_OPTIONS },
              { label: "CPU", key: "cpuMilli", options: CPU_OPTIONS },
              { label: "休眠", key: "idleMinutes", options: IDLE_OPTIONS },
            ] as const
          ).map((item) => (
            <Field key={item.key}>
              <FieldLabel>{item.label}</FieldLabel>
              <Select
                items={item.options}
                value={String(form.resources[item.key])}
                onValueChange={(value) => {
                  if (value !== null)
                    update({
                      resources: {
                        ...form.resources,
                        [item.key]: Number(value),
                      },
                    })
                }}
              >
                <SelectTrigger aria-label={item.label} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {item.options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ))}
        </div>
      </section>
    </>
  )
}

/** 第三步：开放的 action 与生效级别，级别只能调严。 */
function ActionsStep({ draft, form, update }: StepProps) {
  const declared = new Map(
    draft.release.manifest.actions?.map((a) => [a.mode, a]) ?? []
  )
  return (
    <ul className="flex flex-col divide-y">
      {form.actions.map((action) => {
        const decl = declared.get(action.mode)
        const options = effectOptions(decl?.effect ?? action.effect)
        return (
          <li
            key={action.mode}
            className="flex flex-wrap items-center gap-3 py-3"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium">
                {decl?.title ?? action.mode}
              </span>
              <code className="text-xs text-muted-foreground">
                {action.mode}
              </code>
            </div>
            <Select
              items={options}
              value={action.effect}
              onValueChange={(value) => {
                if (value)
                  update({
                    actions: form.actions.map((a) =>
                      a.mode === action.mode ? { ...a, effect: value } : a
                    ),
                  })
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={`${action.mode} 生效级别`}
                className="w-28"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Switch
              checked={action.enabled}
              onCheckedChange={(checked) =>
                update({
                  actions: form.actions.map((a) =>
                    a.mode === action.mode ? { ...a, enabled: checked } : a
                  ),
                })
              }
              aria-label={`开放 ${action.mode}`}
            />
          </li>
        )
      })}
    </ul>
  )
}

/** 最后一步：检查清单、部署结果与各阶段状态。 */
/** 展示部署检查和服务端返回的各步骤结果。 */
function ReviewStep({
  draft,
  form,
  missing,
  dbTest,
  result,
}: {
  draft: DeployDraft
  form: DeployForm
  missing: string[]
  dbTest: { ok: boolean; message: string } | null
  result: Deployment | null
}) {
  const { manifest } = draft.release
  const dynamic = manifest.runtime !== SUB_APP_RUNTIME.STATIC
  const checks: {
    label: string
    state: "ok" | "warn" | "bad"
    text: string
  }[] = [
    {
      label: "必填变量",
      state: missing.length ? "bad" : "ok",
      text: missing.length ? `缺少 ${missing.join("、")}` : "已填写",
    },
    { label: "构建期变量不含 secret", state: "ok", text: "已由 manifest 校验" },
    ...(form.storageKind === STORAGE_KIND.POSTGRES
      ? [
          {
            label: "数据库连通性",
            state: dbTest ? (dbTest.ok ? "ok" : "bad") : "warn",
            text: dbTest ? (dbTest.ok ? dbTest.message : "连接失败") : "未测试",
          } as const,
        ]
      : []),
    {
      label: "运行档",
      state: draft.runtimeIssue ? "bad" : "ok",
      text: draft.runtimeIssue
        ? "服务器未配置运行环境"
        : dynamic
          ? `${manifestLabel(manifest)}，独立容器运行`
          : "静态，网关直接提供文件",
    },
    {
      label: `健康检查 ${manifest.healthCheckPath ?? "/"}`,
      state: "ok",
      text: dynamic
        ? "新容器通过检查后才切换流量"
        : "部署时检查，通过后切换流量",
    },
  ]
  const variant = {
    ok: "success-light",
    warn: "warning-light",
    bad: "destructive-light",
  } as const

  return (
    <>
      <ul className="flex flex-col divide-y">
        {checks.map((check) => (
          <li
            key={check.label}
            className="flex items-center justify-between gap-3 py-2.5 text-sm"
          >
            <span>{check.label}</span>
            <Badge variant={variant[check.state]}>{check.text}</Badge>
          </li>
        ))}
      </ul>
      {draft.runtimeIssue && !result && (
        <Alert variant="warning">
          <AlertTriangleIcon aria-hidden="true" />
          <AlertDescription>{draft.runtimeIssue}。</AlertDescription>
        </Alert>
      )}
      {result && (
        <div className="flex flex-col gap-3" role="status" aria-live="polite">
          {result.status === DEPLOYMENT_STATUS.LIVE ? (
            <Alert variant="success">
              <CheckIcon aria-hidden="true" />
              <AlertTitle>部署 #{result.number} 已上线</AlertTitle>
              <AlertDescription>
                r{result.releaseNumber} · 配置 v{result.configNumber}
              </AlertDescription>
            </Alert>
          ) : (
            <Alert variant="destructive">
              <AlertTriangleIcon aria-hidden="true" />
              <AlertTitle>部署 #{result.number} 失败，线上未变</AlertTitle>
              <AlertDescription>{result.error}</AlertDescription>
            </Alert>
          )}
          <ol className="flex flex-col divide-y">
            {result.steps.map((step) => (
              <li
                key={step.name}
                className="flex items-center gap-3 py-2 text-sm"
              >
                <Badge
                  variant={
                    step.status === STEP_STATUS.DONE
                      ? "success-light"
                      : step.status === STEP_STATUS.FAILED
                        ? "destructive-light"
                        : "secondary"
                  }
                >
                  {step.status === STEP_STATUS.DONE
                    ? "完成"
                    : step.status === STEP_STATUS.FAILED
                      ? "失败"
                      : "跳过"}
                </Badge>
                <span className="font-medium">
                  {STEP_LABEL[step.name] ?? step.name}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {step.detail}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  )
}
