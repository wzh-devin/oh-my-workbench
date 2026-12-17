import { useState, type ChangeEvent } from "react"
import { useNavigate, useParams } from "react-router"
import { useMarket } from "../model/market"
import { DEPLOYMENT_STATUS } from "../model/types"
import { toast } from "sonner"
import { CheckIcon, InfoIcon } from "lucide-react"

import { Alert, AlertDescription } from "@/components/reui/alert"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"

import { subAppsApi } from "../api/subapps-api"
import {
  DATABASE_URL,
  databaseTarget,
  initialForm,
  readEnv,
  validTarget,
} from "../model/deploy-form"
import { manifestLabel, STAGE_LABEL, EFFECT_ORDER } from "../model/format"
import type { ConfigInput, DeployDraft, ActionEffect } from "../model/types"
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
  infra: "资源与出口",
  actions: "权限",
  review: "检查配置",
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
      <div className="flex flex-col gap-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  return <WizardBody key={draft.release.id} draft={draft} />
}

/** 在本地合并用户输入，必填项完整且用户确认后才能提交配置。 */
function WizardBody({ draft }: { draft: DeployDraft }) {
  const { app, reload } = useAppContext()
  const { refreshMarket } = useMarket()
  const navigate = useNavigate()
  const { release, base } = draft
  const { manifest } = release
  const { web, api } = manifest.components
  const steps: StepId[] = [
    ...(manifest.env?.length ? [STEP.ENV] : []),
    ...(api ? [STEP.INFRA] : []),
    ...(manifest.actions?.length || manifest.uses?.length
      ? [STEP.ACTIONS]
      : []),
    STEP.REVIEW,
  ]
  const [active, setActive] = useState(1)
  const [form, setForm] = useState<ConfigInput>(() => initialForm(draft))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const current = steps[active - 1]
  const missing = (manifest.env ?? []).filter(
    (decl, i) => decl.required && !form.env[i].keep && !form.env[i].value
  )
  const database = form.env.find((item) => item.key === DATABASE_URL)
  const previous = base?.egress?.[0]
  const [manual, setManual] = useState(form.egress[0] ?? "")
  const detected =
    manifest.deploymentEgress && database
      ? database.keep
        ? previous
        : databaseTarget(database.value)
      : undefined
  const target = detected ?? manual.trim().toLowerCase()
  const incomplete = missing.length > 0 || detected === ""
  const needsGrant =
    manifest.deploymentEgress &&
    Boolean(database?.keep || database?.value || target) &&
    !form.egress.includes(target)

  /** 重新填写连接串时，只有完全相同的已确认目标才能沿用授权。 */
  function replaceEnv(env: ConfigInput["env"]) {
    const next = env.find((item) => item.key === DATABASE_URL)
    if (
      !manifest.deploymentEgress ||
      !next ||
      (next.keep === database?.keep && next.value === database.value)
    ) {
      setForm({ ...form, env })
      return
    }
    const candidate = next.keep ? previous : databaseTarget(next.value)
    setManual("")
    setForm({
      ...form,
      env,
      egress:
        candidate &&
        (form.egress.includes(candidate) ||
          (base?.releaseId === release.id && candidate === previous))
          ? [candidate]
          : [],
    })
  }

  /** 只在浏览器内读取文件，按清单匹配字段并取消对应密钥的复用。 */
  async function importEnv(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setBusy(true)
    setMessage("")
    try {
      if (file.size > 65536) throw new Error(".env 文件不能超过 64 KiB")
      const values = readEnv(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer()
        ),
        form.env
      )
      if (!values.size) throw new Error("文件中没有可导入的环境变量")
      replaceEnv(
        form.env.map((item) =>
          values.has(item.key)
            ? { ...item, value: values.get(item.key)!, keep: false }
            : item
        )
      )
      toast.success("已导入 " + values.size + " 个变量")
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "导入失败，请重新选择文件"
      )
    } finally {
      setBusy(false)
    }
  }

  /** 分开保存与发布，发布只引用服务端确认的配置版本。 */
  async function save(publish: boolean) {
    setBusy(true)
    setMessage("")
    try {
      const config = await subAppsApi.saveConfig(
        app.id,
        release.id,
        base?.id ?? "0",
        form
      )
      if (publish) {
        try {
          const result = await subAppsApi.publish(app.id, {
            configId: config.id,
          })
          if (result.status === DEPLOYMENT_STATUS.LIVE)
            toast.success("已发布 r" + release.number + " · v" + config.number)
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
      } else toast.success("已保存配置 v" + config.number)
      await reload()
      navigate("/apps/" + app.id + "/versions")
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败，请重试")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-3">
      <Card className="min-w-0 xl:col-span-2">
        <CardHeader>
          <CardTitle>配置 r{release.number}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {steps.length > 1 && (
            <Stepper
              value={active}
              onValueChange={setActive}
              indicators={{ completed: <CheckIcon aria-hidden="true" /> }}
            >
              <StepperNav className="flex-wrap">
                {steps.map((step, i) => (
                  <StepperItem
                    key={step}
                    step={i + 1}
                    completed={i + 1 < active}
                  >
                    <StepperTrigger
                      disabled={
                        busy ||
                        (incomplete && step !== STEP.ENV) ||
                        (!!needsGrant &&
                          step !== STEP.ENV &&
                          step !== STEP.INFRA)
                      }
                    >
                      <StepperIndicator>{i + 1}</StepperIndicator>
                      <StepperTitle>{STEP_TITLE[step]}</StepperTitle>
                    </StepperTrigger>
                    {i + 1 < steps.length && <StepperSeparator />}
                  </StepperItem>
                ))}
              </StepperNav>
            </Stepper>
          )}
          {current === STEP.ENV && (
            <>
              <Field>
                <FieldLabel htmlFor="dotenv">导入 .env</FieldLabel>
                <Input
                  disabled={busy}
                  id="dotenv"
                  type="file"
                  onChange={importEnv}
                />
                <FieldDescription>
                  可手动填写或导入文件。文件仅在本机解析，保存时才提交配置。
                </FieldDescription>
              </Field>
              <p
                role="status"
                className="text-sm wrap-anywhere text-muted-foreground"
              >
                {detected === ""
                  ? "请填写单个有效的 PostgreSQL 主机和端口，不能使用回环地址或查询参数覆盖目标。"
                  : missing.length
                    ? "还需填写 " + missing.map((decl) => decl.key).join("、")
                    : "必填项已填齐"}
              </p>
              {manifest.env?.map((decl, i) => {
                const item = form.env[i]
                const saved = base?.env.find(
                  (previous) =>
                    previous.key === decl.key &&
                    previous.secret &&
                    previous.hasValue
                )
                /** 同步更新同一行的值和密钥复用状态。 */
                const change = (value: string, keep = false) =>
                  replaceEnv(
                    form.env.map((row, index) =>
                      index === i ? { ...item, value, keep } : row
                    )
                  )
                return (
                  <Field key={decl.key}>
                    <FieldLabel htmlFor={"env-" + decl.key}>
                      {decl.key} · {STAGE_LABEL[decl.stage]}
                      {decl.secret ? " · 密钥" : ""}
                      {decl.required ? " · 必填" : ""}
                    </FieldLabel>
                    <Input
                      id={"env-" + decl.key}
                      type={decl.secret ? "password" : "text"}
                      disabled={busy || item.keep}
                      value={item.value}
                      required={decl.required && !item.keep}
                      maxLength={8192}
                      autoComplete="off"
                      onChange={(e) => change(e.target.value)}
                    />
                    {decl.description && (
                      <FieldDescription>{decl.description}</FieldDescription>
                    )}
                    {decl.secret && saved && (
                      <FieldLabel>
                        <Checkbox
                          disabled={busy}
                          checked={item.keep}
                          onCheckedChange={(checked) =>
                            change("", checked === true)
                          }
                        />
                        沿用 v{base?.number} 中的密钥
                      </FieldLabel>
                    )}
                  </Field>
                )
              })}
            </>
          )}
          {current === STEP.INFRA && (
            <>
              {(
                [
                  ["memoryMiB", "内存 (MiB)"],
                  ["cpuMilli", "CPU (毫核)"],
                  ["idleMinutes", "空闲休眠 (分钟)"],
                ] as const
              ).map(([key, label]) => (
                <Field key={key}>
                  <FieldLabel htmlFor={key}>{label}</FieldLabel>
                  <Input
                    id={key}
                    type="number"
                    value={form.resources[key] ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        resources: {
                          ...form.resources,
                          [key]:
                            e.target.value === ""
                              ? undefined
                              : Number(e.target.value),
                        },
                      })
                    }
                  />
                </Field>
              ))}
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">允许访问的出口</legend>
                {manifest.deploymentEgress ? (
                  <>
                    {detected === undefined && (
                      <Field>
                        <FieldLabel htmlFor="tcp-target">TCP 目标</FieldLabel>
                        <Input
                          id="tcp-target"
                          value={manual}
                          autoComplete="off"
                          placeholder="db.example.com:5432"
                          onChange={(event) => {
                            setManual(event.target.value)
                            setForm({ ...form, egress: [] })
                          }}
                        />
                        <FieldDescription>
                          只填写主机和端口。未授权时禁止主动外连。
                        </FieldDescription>
                      </Field>
                    )}
                    {previous && previous !== target && (
                      <p
                        role="status"
                        className="text-sm wrap-anywhere text-muted-foreground"
                      >
                        上次授权 {previous}，新目标需要重新确认。
                      </p>
                    )}
                    {validTarget(target) ? (
                      <FieldLabel className="wrap-anywhere">
                        <Checkbox
                          checked={form.egress.includes(target)}
                          onCheckedChange={(checked) =>
                            setForm({
                              ...form,
                              egress: checked ? [target] : [],
                            })
                          }
                        />
                        允许{manifest.name}通过 TCP 访问 {target}
                      </FieldLabel>
                    ) : (
                      needsGrant && (
                        <p
                          role="alert"
                          className="text-sm text-muted-foreground"
                        >
                          请填写有效的主机和端口后确认授权。
                        </p>
                      )
                    )}
                  </>
                ) : manifest.egress?.length ? (
                  manifest.egress.map((host) => (
                    <FieldLabel key={host}>
                      <Checkbox
                        checked={form.egress.includes(host)}
                        onCheckedChange={(checked) =>
                          setForm({
                            ...form,
                            egress: checked
                              ? [...form.egress, host]
                              : form.egress.filter((value) => value !== host),
                          })
                        }
                      />
                      {host}
                    </FieldLabel>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">
                    此版本没有申请网络出口。
                  </p>
                )}
              </fieldset>
            </>
          )}
          {current === STEP.ACTIONS && (
            <>
              {manifest.actions?.map((decl, i) => {
                const item = form.actions[i]
                return (
                  <Field key={decl.mode}>
                    <FieldLabel>
                      <Switch
                        checked={item.enabled}
                        onCheckedChange={(enabled) =>
                          setForm({
                            ...form,
                            actions: form.actions.map((row, index) =>
                              index === i ? { ...item, enabled } : row
                            ),
                          })
                        }
                      />
                      {decl.title} · {decl.mode}
                    </FieldLabel>
                    {decl.description && (
                      <FieldDescription>{decl.description}</FieldDescription>
                    )}
                    <Select
                      disabled={!item.enabled}
                      value={item.effect}
                      onValueChange={(value) =>
                        setForm({
                          ...form,
                          actions: form.actions.map((row, index) =>
                            index === i
                              ? { ...item, effect: value as ActionEffect }
                              : row
                          ),
                        })
                      }
                    >
                      <SelectTrigger aria-label={decl.title + " 权限级别"}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {EFFECT_ORDER.filter((option) =>
                          draft.allowedEffects[item.mode].includes(option.value)
                        ).map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )
              })}
              {!!manifest.uses?.length && (
                <FieldDescription>
                  授权后，此应用可在后台直接调用已勾选的操作，无需逐次确认。
                </FieldDescription>
              )}
              {manifest.uses?.map((use) => {
                const grant = draft.availableUses.find(
                  (item) => item.appId === use.appId && item.mode === use.mode
                )
                return (
                  <Field key={use.appId + "/" + use.mode}>
                    <FieldLabel>
                      <Switch
                        disabled={!grant}
                        checked={!!grant && form.uses.includes(grant)}
                        onCheckedChange={(checked) => {
                          if (!grant) return
                          setForm({
                            ...form,
                            uses: checked
                              ? [...form.uses, grant]
                              : form.uses.filter((item) => item !== grant),
                          })
                        }}
                      />
                      允许调用 {use.appId} / {use.mode}
                    </FieldLabel>
                    <FieldDescription>
                      {use.reason} ·{" "}
                      {grant
                        ? EFFECT_ORDER.find(
                            (item) => item.value === grant.effect
                          )?.label
                        : "目标应用、操作或跨应用调用未启用"}
                    </FieldDescription>
                  </Field>
                )
              })}
            </>
          )}
          {current === STEP.REVIEW && (
            <div className="flex flex-col gap-3 text-sm wrap-anywhere">
              <p>
                环境变量 ·{" "}
                {form.env.length
                  ? form.env
                      .map(
                        (item) =>
                          item.key +
                          (item.keep
                            ? "（沿用）"
                            : item.value
                              ? "（已填）"
                              : "（未填）")
                      )
                      .join("、")
                  : "无"}
              </p>
              {api && (
                <>
                  <p>
                    资源 · {form.resources.memoryMiB ?? "默认"} MiB ·{" "}
                    {form.resources.cpuMilli ?? "默认"} 毫核 · 空闲{" "}
                    {form.resources.idleMinutes ??
                      draft.defaults.idleMinutes ??
                      0}{" "}
                    分钟
                  </p>
                  <p>网络出口 · {form.egress.join("、") || "无"}</p>
                  <p>
                    启用操作 ·{" "}
                    {form.actions
                      .filter((action) => action.enabled)
                      .map((action) => action.mode + " (" + action.effect + ")")
                      .join("、") || "无"}
                  </p>
                  {!!manifest.uses?.length && (
                    <p>
                      后台调用授权 ·{" "}
                      {form.uses
                        .map(
                          (grant) =>
                            grant.appId +
                            " / " +
                            grant.mode +
                            " (" +
                            grant.effect +
                            ")"
                        )
                        .join("、") || "无"}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          {message && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
        </CardContent>
        <CardFooter className="flex flex-wrap gap-2">
          {active > 1 && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setActive(active - 1)}
            >
              上一步
            </Button>
          )}
          {current === STEP.REVIEW ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busy || incomplete || needsGrant}
                onClick={() => void save(false)}
              >
                保存配置
              </Button>
              <Button
                type="button"
                disabled={
                  busy || incomplete || needsGrant || !!draft.runtimeIssue
                }
                onClick={() => void save(true)}
              >
                {busy ? "处理中…" : "保存并发布"}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              disabled={
                busy || incomplete || (current === STEP.INFRA && needsGrant)
              }
              onClick={() => setActive(active + 1)}
            >
              下一步
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              navigate(
                app.system && !app.liveRelease
                  ? "/apps"
                  : "/apps/" + app.id + "/versions"
              )
            }
          >
            取消
          </Button>
        </CardFooter>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            Release r{release.number} · {manifestLabel(release.manifest)}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-4">
          {draft.runtimeIssue && (
            <Alert variant="info" role="status">
              <InfoIcon aria-hidden="true" />
              <AlertDescription>{draft.runtimeIssue}</AlertDescription>
            </Alert>
          )}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm wrap-anywhere">
            {manifest.navigation && (
              <>
                <dt className="text-muted-foreground">菜单路径</dt>
                <dd>{manifest.navigation.path}</dd>
              </>
            )}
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
    </div>
  )
}
