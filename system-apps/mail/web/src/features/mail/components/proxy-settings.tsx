import { Fragment, useEffect, useId, useRef, useState } from "react"
import {
  ActivityIcon,
  BellRingIcon,
  EyeIcon,
  EyeOffIcon,
  NetworkIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import { OptionSelect } from "@/components/shared/option-select"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { FieldHelp } from "@/features/settings/components/sections/field-help"
import { EmptyState } from "@/features/workbench/components/components"
import { MailApiError, mailRequest } from "../api/api"
import { MAIL_PROVIDER } from "../model/model"
import {
  PROXY_MODE,
  PROXY_SERVICE,
  endpointInput,
  proxyInput,
  proxySchema,
  proxyTestSchema,
  type ProxyMode,
  type ProxyEndpoint,
  type ProxySettings,
  type ProxyService,
} from "../model/proxy"
import { MailProviderIcon } from "./mail-provider-icon"

const modes = [
  { value: PROXY_MODE.DIRECT, label: "直连" },
  { value: PROXY_MODE.SHARED, label: "统一代理" },
  { value: PROXY_MODE.CUSTOM, label: "独立代理" },
]
const services = [
  {
    id: PROXY_SERVICE.QQ,
    label: "QQ 邮箱",
    icon: <MailProviderIcon provider={MAIL_PROVIDER.QQ} />,
    target: "imap.qq.com:993",
  },
  {
    id: PROXY_SERVICE.GMAIL,
    label: "Gmail",
    icon: <MailProviderIcon provider={MAIL_PROVIDER.GMAIL} />,
    target: "imap.gmail.com:993",
  },
  {
    id: PROXY_SERVICE.PUSH,
    label: "系统推送",
    icon: <BellRingIcon />,
    target: "fcm.googleapis.com:443",
  },
]

/** 统一和独立线路共用地址、认证开关以及密码保留规则。 */
function EndpointFields({
  label,
  value,
  saved,
  required,
  onChange,
}: {
  label: string
  value: ProxyEndpoint
  saved: ProxyEndpoint
  required: boolean
  onChange: (value: ProxyEndpoint) => void
}) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const retained =
    !!saved.username &&
    saved.address === value.address.trim() &&
    saved.username === value.username.trim()
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>SOCKS5 地址</Label>
        <div className="flex items-center gap-2">
          <Label
            htmlFor={id + "-auth"}
            className="cursor-pointer text-xs text-muted-foreground"
          >
            <span className="sr-only">{label}</span>身份认证
          </Label>
          <Switch
            id={id + "-auth"}
            checked={value.authenticate}
            onCheckedChange={(checked) => {
              setVisible(false)
              onChange({
                ...value,
                authenticate: checked,
                password: "",
                username: checked ? saved.username : "",
              })
            }}
          />
        </div>
      </div>
      <InputGroup>
        <InputGroupAddon>
          <NetworkIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          aria-label={label + "地址"}
          spellCheck={false}
          autoComplete="off"
          required={required || value.authenticate}
          placeholder="socks5://127.0.0.1:7890"
          value={value.address}
          onChange={(event) =>
            onChange({ ...value, address: event.target.value })
          }
        />
      </InputGroup>
      {value.authenticate && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={id + "-username"}>用户名</Label>
            <Input
              id={id + "-username"}
              aria-label={label + "用户名"}
              pattern=".*\S.*"
              required
              autoComplete="off"
              value={value.username}
              onChange={(event) =>
                onChange({ ...value, username: event.target.value })
              }
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex h-4 items-center gap-0.5">
              <Label htmlFor={id + "-password"}>密码</Label>
              <FieldHelp label={label + "密码"}>
                地址和用户名不变时，留空会沿用已保存的密码。关闭身份认证并保存可清除密码。
              </FieldHelp>
            </div>
            <InputGroup>
              <InputGroupInput
                id={id + "-password"}
                aria-label={label + "密码"}
                required={!retained}
                autoComplete="new-password"
                placeholder={retained ? "已保存" : ""}
                type={visible ? "text" : "password"}
                value={value.password}
                onChange={(event) =>
                  onChange({ ...value, password: event.target.value })
                }
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  aria-label={(visible ? "隐藏" : "显示") + label + "密码"}
                  aria-pressed={visible}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? (
                    <EyeOffIcon aria-hidden="true" />
                  ) : (
                    <EyeIcon aria-hidden="true" />
                  )}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </div>
        </div>
      )}
    </div>
  )
}

/** 每项服务独立测试草稿，编辑线路或离开页面时丢弃过期的测试结果。 */
function ServiceRoute({
  service,
  draft,
  saved,
  onChange,
  disabled,
}: {
  service: (typeof services)[number]
  draft: ProxySettings
  saved: ProxySettings
  onChange: (next: ProxySettings["routes"][ProxyService]) => void
  disabled: boolean
}) {
  const { id, label, icon, target } = service
  const route = draft.routes[id]
  const endpoint = route.mode === PROXY_MODE.SHARED ? draft.shared : route
  const [result, setResult] = useState<
    { latencyMs: number } | { error: string }
  >()
  const [pending, setPending] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    setResult(undefined)
    setPending(false)
    return () => request.current?.abort()
  }, [route, endpoint])

  /** 测试只发送当前服务所需的参数，不会保存表单。 */
  async function test() {
    if (
      route.mode !== PROXY_MODE.DIRECT &&
      endpoint.authenticate &&
      !endpoint.username.trim()
    ) {
      setResult({ error: "请填写代理用户名" })
      return
    }
    const controller = new AbortController()
    request.current = controller
    setResult(undefined)
    setPending(true)
    try {
      const response = await mailRequest(
        "/proxy/test",
        "POST",
        proxyTestSchema,
        controller.signal,
        {
          version: draft.version,
          service: id,
          route: {
            mode: route.mode,
            ...(route.mode === PROXY_MODE.DIRECT
              ? {}
              : endpointInput(endpoint)),
          },
        }
      )
      if (!controller.signal.aborted) setResult(response)
    } catch (error) {
      if (!controller.signal.aborted)
        setResult({
          error: error instanceof Error ? error.message : "测试失败，请重试",
        })
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <IconTile size="sm" variant="frame" aria-hidden="true">
            {icon}
          </IconTile>
          <div className="flex items-center gap-0.5">
            <span className="font-medium">{label}</span>
            <FieldHelp label={label + "连接"}>
              测试会通过当前选择的线路验证到 {target} 的 TLS
              连接，不登录邮箱或发送通知。
              {id === PROXY_SERVICE.PUSH
                ? "推送测试以 Google 为例，实际服务取决于浏览器。"
                : ""}
            </FieldHelp>
          </div>
          <span role="status">
            {result && "latencyMs" in result && (
              <Badge variant="success-light">
                已连通 · {result.latencyMs} ms
              </Badge>
            )}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <OptionSelect<ProxyMode>
            label={label + "连接方式"}
            value={route.mode}
            options={modes}
            disabled={disabled}
            className="w-36"
            onValueChange={(mode) => onChange({ ...route, mode })}
          />
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={pending || disabled}
            onClick={test}
            aria-label={"测试" + label + "连接"}
          >
            {pending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <ActivityIcon aria-hidden="true" />
            )}
            测试
          </Button>
        </div>
      </div>
      {route.mode === PROXY_MODE.CUSTOM && (
        <EndpointFields
          label={label + "独立代理"}
          required
          saved={saved.routes[id]}
          value={route}
          onChange={(value) => onChange({ ...value, mode: route.mode })}
        />
      )}
      {result && "error" in result && (
        <p role="alert" className="text-sm text-destructive">
          {result.error}
        </p>
      )}
    </div>
  )
}

/** 在同一份版本化草稿内编辑所有服务，保存成功后用脱敏响应替换密码。 */
export function MailProxySettings() {
  const [saved, setSaved] = useState<ProxySettings>()
  const [draft, setDraft] = useState<ProxySettings>()
  const [attempt, setAttempt] = useState(0)
  const [failure, setFailure] = useState("")
  const [conflict, setConflict] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setFailure("")
    setConflict(false)
    setDraft(undefined)
    void mailRequest("/proxy", "GET", proxySchema, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setSaved(value)
        setDraft(value)
      },
      (error) => {
        if (!controller.signal.aborted)
          setFailure(
            error instanceof Error ? error.message : "代理设置加载失败"
          )
      }
    )
    return () => controller.abort()
  }, [attempt])

  /** 使用乐观版本校验，避免覆盖其他窗口刚保存的线路。 */
  async function save(value: ProxySettings) {
    setSaving(true)
    try {
      const next = await mailRequest(
        "/proxy",
        "PUT",
        proxySchema,
        undefined,
        proxyInput(value)
      )
      setSaved(next)
      setDraft(next)
      toast.success("网络代理设置已保存")
    } catch (error) {
      if (error instanceof MailApiError && error.status === 409)
        setConflict(true)
      else
        toast.error(error instanceof Error ? error.message : "代理设置保存失败")
    } finally {
      setSaving(false)
    }
  }
  if (failure)
    return (
      <EmptyState
        title={failure}
        action="重试"
        onAction={() => setAttempt(attempt + 1)}
      />
    )
  if (!draft || !saved)
    return (
      <div
        className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6 sm:py-10"
        role="status"
        aria-label="正在读取代理设置"
      >
        <Skeleton className="h-32" />
        <Skeleton className="h-56" />
      </div>
    )
  const changed = JSON.stringify(draft) !== JSON.stringify(saved)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form
        className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6 sm:py-10"
        onSubmit={(event) => {
          event.preventDefault()
          if (changed && !saving && !conflict) void save(draft)
        }}
      >
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-8">
          <section className="flex flex-col gap-3" aria-label="统一代理">
            <div className="flex items-center gap-1">
              <h2 className="text-base font-semibold tracking-tight">
                统一代理
              </h2>
              <FieldHelp label="统一代理">
                仅用于下方选择了统一代理的服务。填写后端可访问的主机和端口，支持
                socks5:// 和
                socks5h://。工作台容器中请使用网关可达的地址，内网代理需先保存再测试。
              </FieldHelp>
            </div>
            <Card>
              <CardContent>
                <EndpointFields
                  label="统一代理"
                  value={draft.shared}
                  saved={saved.shared}
                  required={Object.values(draft.routes).some(
                    (route) => route.mode === PROXY_MODE.SHARED
                  )}
                  onChange={(shared) => setDraft({ ...draft, shared })}
                />
              </CardContent>
            </Card>
          </section>
          <section className="flex flex-col gap-3" aria-label="服务连接">
            <div className="flex items-center gap-1">
              <h2 className="text-base font-semibold tracking-tight">
                服务连接
              </h2>
              <FieldHelp label="服务连接">
                直连不使用邮箱代理。统一代理共用上方配置，独立代理只对当前服务生效。切走独立代理并保存会清除其配置。测试使用当前表单，保存后才会应用到服务。
              </FieldHelp>
            </div>
            <Card>
              <CardContent className="flex flex-col gap-4">
                {services.map((service, index) => (
                  <Fragment key={service.id}>
                    {index > 0 && <Separator />}
                    <ServiceRoute
                      service={service}
                      draft={draft}
                      saved={saved}
                      disabled={saving}
                      onChange={(route) =>
                        setDraft({
                          ...draft,
                          routes: { ...draft.routes, [service.id]: route },
                        })
                      }
                    />
                  </Fragment>
                ))}
              </CardContent>
            </Card>
          </section>
        </fieldset>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {conflict ? (
            <>
              <span role="alert" className="mr-auto text-sm text-destructive">
                设置已在其他窗口更新
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAttempt(attempt + 1)}
              >
                重新加载
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={!changed || saving}
                onClick={() => setDraft(saved)}
              >
                撤销更改
              </Button>
              <Button type="submit" disabled={!changed || saving}>
                {saving && <Spinner aria-hidden="true" />}保存设置
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  )
}
