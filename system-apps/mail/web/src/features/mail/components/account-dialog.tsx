import { useId, useRef, useState, type FormEvent } from "react"
import { Combobox } from "@base-ui/react/combobox"
import { toast } from "sonner"
import {
  ArrowUpRightIcon,
  BellIcon,
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { FieldHelp } from "@/features/settings/components/sections/field-help"
import { saveMailAccount, useMail } from "../model/store"
import {
  MAIL_PROVIDER,
  type MailAccount,
  type MailProvider,
} from "../model/model"
import { MailProviderIcon } from "./mail-provider-icon"

const providers = Object.values(MAIL_PROVIDER)
const services = {
  [MAIL_PROVIDER.QQ]: {
    label: "QQ 邮箱",
    suffix: "@qq.com",
    host: "imap.qq.com",
    credential: "授权码",
    url: "https://mail.qq.com/",
    help: "登录 QQ 邮箱，在「设置 → 账号与安全 → 安全设置」中开启 IMAP 服务，生成授权码。",
  },
  [MAIL_PROVIDER.GMAIL]: {
    label: "Gmail",
    suffix: "@gmail.com",
    host: "imap.gmail.com",
    credential: "应用专用密码",
    url: "https://myaccount.google.com/apppasswords",
    help: "登录 Google 账号，开启两步验证后，为邮箱创建应用专用密码。",
  },
} as const

/** 在邮箱地址末尾选择服务商，按名称或域名过滤，列表独立滚动。 */
function ProviderPicker({
  provider,
  onSelect,
  disabled,
}: {
  provider: MailProvider | null
  onSelect: (next: MailProvider) => void
  disabled: boolean
}) {
  return (
    <Combobox.Root<MailProvider>
      items={providers}
      value={provider}
      disabled={disabled}
      autoHighlight
      filter={(item, query) => {
        const { label, suffix } = services[item]
        return `${label} ${suffix}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())
      }}
      onValueChange={(next) => {
        if (next) onSelect(next)
      }}
    >
      <InputGroupAddon align="inline-end">
        <Combobox.Trigger
          aria-label={
            provider
              ? `邮箱服务商，当前为 ${services[provider].label}`
              : "选择邮箱服务商"
          }
          render={
            <InputGroupButton
              type="button"
              size="sm"
              className="group/provider max-w-[45vw]"
            />
          }
        >
          {provider && (
            <>
              <MailProviderIcon provider={provider} />
              <span className="truncate" aria-live="polite">
                {services[provider].suffix}
              </span>
            </>
          )}
          <ChevronDownIcon
            aria-hidden="true"
            className="transition-transform group-aria-expanded/provider:rotate-180 motion-reduce:transition-none"
          />
        </Combobox.Trigger>
      </InputGroupAddon>
      <Combobox.Portal>
        <Combobox.Positioner
          align="end"
          sideOffset={6}
          className="isolate z-50"
        >
          <Combobox.Popup
            aria-label="选择邮箱服务商"
            className="flex max-h-(--available-height) w-64 max-w-(--available-width) origin-(--transform-origin) flex-col overflow-hidden rounded-lg bg-popover text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none"
          >
            <div className="flex shrink-0 items-center gap-2 border-b px-3">
              <SearchIcon
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
              <Combobox.Input
                aria-label="搜索邮箱服务商"
                placeholder="搜索服务商或域名"
                className="min-w-0 flex-1 bg-transparent py-2 outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Combobox.Empty className="text-center text-muted-foreground not-empty:py-4">
              未找到匹配的邮箱服务商
            </Combobox.Empty>
            <Combobox.List className="max-h-60 min-h-0 overflow-y-auto overscroll-contain p-1 empty:hidden">
              {(item: MailProvider) => (
                <Combobox.Item
                  key={item}
                  value={item}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <MailProviderIcon provider={item} />
                  <span className="truncate">{services[item].label}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {services[item].suffix}
                  </span>
                  <Combobox.ItemIndicator className="ml-auto">
                    <CheckIcon className="size-4" aria-hidden="true" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}

/** 保留编辑版本和未提交的草稿，只有验证并保存成功后才关闭。 */
export function MailAccountDialog({
  source,
  onClose,
}: {
  source?: MailAccount
  onClose: () => void
}) {
  const id = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const { busyIds } = useMail()
  const [name, setName] = useState(source?.name ?? "")
  const [version] = useState(source?.version)
  const [provider, setProvider] = useState<MailProvider>(
    source?.provider ?? MAIL_PROVIDER.QQ
  )
  const service = services[provider]
  const [username, setUsername] = useState(
    source?.email.slice(0, source.email.lastIndexOf("@")) ?? ""
  )
  const suffix =
    source?.email.slice(source.email.lastIndexOf("@")) ?? service.suffix
  const [credential, setCredential] = useState("")
  const [visible, setVisible] = useState(false)
  const [enabled, setEnabled] = useState(source?.enabled ?? true)
  const [notifyEnabled, setNotifyEnabled] = useState(
    source?.notifyEnabled ?? true
  )
  const [submitted, setSubmitted] = useState(false)
  const pending = busyIds.includes(source?.id ?? "account:create")
  const errors = {
    name: !name.trim() && "请填写显示名称",
    email:
      (!username || /[@\s]/.test(username)) &&
      "请输入用户名或支持的完整邮箱地址",
    credential: !source && !credential.trim() && `请填写${service.credential}`,
  }

  /** 切换服务商时清空旧凭据，防止把授权码发到另一家服务器。 */
  function selectService(next: MailProvider) {
    if (provider === next) return
    setProvider(next)
    setCredential("")
    setVisible(false)
    setSubmitted(false)
  }

  /** 聚焦首个无效字段，提交时保留原账号的版本和固定地址。 */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setSubmitted(true)
    for (const [field, message] of Object.entries(errors)) {
      if (!message) continue
      event.currentTarget
        .querySelector<HTMLInputElement>(`input[name="${field}"]`)
        ?.focus()
      toast.error(message, { id, position: "top-center" })
      return
    }
    toast.dismiss(id)
    setVisible(false)
    const saved = await saveMailAccount(
      {
        name,
        provider,
        email: `${username}${suffix}`,
        credential,
        enabled,
        notifyEnabled,
        version,
      },
      source?.id
    )
    if (saved) {
      setCredential("")
      toast.success(source ? "邮箱已保存" : "邮箱已添加")
      onClose()
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        initialFocus={nameInput}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{source ? "管理邮箱" : "添加邮箱"}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={submit}
          noValidate
          className="flex min-w-0 flex-col gap-4"
        >
          <Field className="gap-1">
            <div className="flex items-center gap-0.5">
              <FieldLabel htmlFor={`${id}-name`}>显示名称</FieldLabel>
              <FieldHelp label="显示名称">
                为邮箱起个方便辨认的名字，仅在此应用中显示。
              </FieldHelp>
            </div>
            <Input
              id={`${id}-name`}
              ref={nameInput}
              name="name"
              placeholder="工作邮箱"
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={submitted && !!errors.name}
              maxLength={100}
              required
              disabled={pending}
            />
          </Field>
          <Field className="gap-1">
            <div className="flex items-center gap-0.5">
              <FieldLabel htmlFor={`${id}-email`}>邮箱地址</FieldLabel>
              <FieldHelp label="邮箱地址">
                {source
                  ? "已添加的邮箱地址不能修改。"
                  : "粘贴完整地址可自动识别服务商。"}
                <br />
                IMAP 服务器：{service.host}
                <br />
                端口：993，使用 SSL/TLS 加密。
              </FieldHelp>
            </div>
            <InputGroup>
              <InputGroupInput
                id={`${id}-email`}
                name="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                inputMode="email"
                placeholder="邮箱用户名"
                value={username}
                onChange={(event) => {
                  const value = event.target.value.trim()
                  const normalized = value.toLowerCase()
                  const matched = providers.find((item) =>
                    normalized.endsWith(services[item].suffix)
                  )
                  if (matched) selectService(matched)
                  setUsername(
                    matched
                      ? value.slice(0, -services[matched].suffix.length)
                      : value
                  )
                }}
                aria-invalid={submitted && !!errors.email}
                required
                maxLength={300}
                disabled={!!source || pending}
              />
              {source ? (
                <InputGroupAddon align="inline-end">
                  <MailProviderIcon provider={provider} />
                  {suffix}
                </InputGroupAddon>
              ) : (
                <ProviderPicker
                  provider={username.includes("@") ? null : provider}
                  onSelect={(next) => {
                    // 手动选中后缀时替换已输入的部分域名，保留用户名。
                    setUsername(username.split("@", 1)[0])
                    selectService(next)
                  }}
                  disabled={pending}
                />
              )}
            </InputGroup>
          </Field>
          <Field className="gap-1">
            <div className="flex items-center gap-0.5">
              <FieldLabel htmlFor={`${id}-credential`}>
                {service.credential}
              </FieldLabel>
              <FieldHelp label={service.credential}>
                {source && (
                  <>
                    留空可保留原凭据。
                    <br />
                  </>
                )}
                {service.help}
              </FieldHelp>
              <Button
                nativeButton={false}
                role="link"
                variant="link"
                size="xs"
                className="ml-auto"
                aria-label={`获取 ${service.label} ${service.credential}（官网）`}
                render={
                  <a
                    href={service.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              >
                获取{service.credential}
                <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
              </Button>
            </div>
            <InputGroup>
              <InputGroupInput
                id={`${id}-credential`}
                name="credential"
                type={visible ? "text" : "password"}
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={
                  source ? "••••••••" : `${service.label}${service.credential}`
                }
                value={credential}
                onChange={(event) => setCredential(event.target.value)}
                aria-invalid={submitted && !!errors.credential}
                maxLength={512}
                required={!source}
                disabled={pending}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  aria-label={`${visible ? "隐藏" : "显示"}${service.credential}`}
                  onClick={() => setVisible(!visible)}
                  disabled={pending}
                >
                  {visible ? (
                    <EyeOffIcon aria-hidden="true" />
                  ) : (
                    <EyeIcon aria-hidden="true" />
                  )}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <Separator />
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-0.5">
              <FieldLabel htmlFor={`${id}-enabled`} className="cursor-pointer">
                <RefreshCwIcon
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                自动同步
              </FieldLabel>
              <FieldHelp label="自动同步">
                开启后，应用会在后台同步这个邮箱的新邮件。
              </FieldHelp>
              <Switch
                className="ml-auto"
                id={`${id}-enabled`}
                checked={enabled}
                onCheckedChange={setEnabled}
                disabled={pending}
              />
            </div>
            <div className="flex items-center gap-0.5">
              <FieldLabel htmlFor={`${id}-notify`} className="cursor-pointer">
                <BellIcon
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                来信通知
              </FieldLabel>
              <FieldHelp label="来信通知">
                开启后，这个邮箱收到新邮件时会按通知设置提醒你。
              </FieldHelp>
              <Switch
                className="ml-auto"
                id={`${id}-notify`}
                checked={notifyEnabled}
                onCheckedChange={setNotifyEnabled}
                disabled={pending}
              />
            </div>
          </div>
          <DialogFooter className="flex-row justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={pending}
            >
              取消
            </Button>
            <Button type="submit" disabled={pending} aria-live="polite">
              {pending && (
                <Spinner
                  aria-hidden="true"
                  className="motion-reduce:animate-none"
                />
              )}
              {pending ? "验证中" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
