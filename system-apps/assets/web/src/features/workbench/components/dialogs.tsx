import { useId, useState } from "react"
import {
  type LucideIcon,
  CheckIcon,
  ChevronDownIcon,
  CloudIcon,
  CopyIcon,
  CircleHelpIcon,
  EyeIcon,
  EyeOffIcon,
  FolderTreeIcon,
  GlobeIcon,
  HardDriveIcon,
  KeyRoundIcon,
  Link2Icon,
  LockIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ServerIcon,
  TagIcon,
} from "lucide-react"
import { motion } from "motion/react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/reui/alert"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  detectStorageProvider,
  STORAGE_ADDRESSING_STYLE,
  STORAGE_PROVIDER_PRESETS,
  type StorageAddressingStyle,
  type StorageProviderPreset,
} from "./storage-provider"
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { storageInputSchema, type StorageConnection } from "../model/model"
import {
  getAssets,
  loadAssets,
  saveAssetConnection,
  testAssetConnection,
} from "@/features/assets/model/store"
import { AssetApiError } from "@/features/assets/api/api"
import { cn } from "@/lib/utils"

const ADDRESSING_OPTIONS = [
  {
    value: STORAGE_ADDRESSING_STYLE.PATH,
    label: "路径寻址",
    example: "endpoint/bucket",
  },
  {
    value: STORAGE_ADDRESSING_STYLE.VIRTUAL,
    label: "虚拟主机",
    example: "bucket.endpoint",
  },
] as const

const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 预览当前 Endpoint、Bucket、前缀与寻址方式组合后的实际请求地址。 */
function formatEndpointPreview(
  endpoint: string,
  bucket: string,
  prefix: string,
  style: StorageAddressingStyle
): string {
  const url = new URL(endpoint.trim())
  const host =
    style === STORAGE_ADDRESSING_STYLE.VIRTUAL
      ? `${bucket.trim()}.${url.host}`
      : `${url.host}/${bucket.trim()}`
  const path = prefix.split("/").map(encodeURIComponent).join("/")
  return `${url.protocol}//${host}/${path}/`
}

/** false表示调用方已反馈失败；异常兜底通知，删除成功后才关闭。 */
export function DeleteConfirm({
  open,
  onOpenChange,
  title,
  description,
  onConfirm,
  error,
  onReload,
  reloading = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  onConfirm: () => boolean | Promise<boolean>
  error?: string
  onReload?: () => void
  reloading?: boolean
}) {
  const [pending, setPending] = useState(false)
  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!pending && !reloading) onOpenChange(value)
      }}
    >
      <AlertDialogContent aria-busy={pending || reloading}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {error && onReload && (
            <Button
              type="button"
              variant="outline"
              disabled={pending || reloading}
              onClick={onReload}
            >
              重新加载
            </Button>
          )}
          <AlertDialogCancel disabled={pending || reloading}>
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={pending || reloading}
            onClick={async (event) => {
              event.preventDefault()
              if (pending) return
              setPending(true)
              try {
                if (await onConfirm()) {
                  toast.success("已删除")
                  onOpenChange(false)
                }
              } catch {
                toast.error("删除失败，请重试。")
              } finally {
                setPending(false)
              }
            }}
          >
            确认删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** 只把可编辑配置放进草稿，凭证留空表示沿用已保存的值。 */
function connectionDraft(source?: StorageConnection) {
  return {
    name: source?.name ?? "",
    endpoint: source?.endpoint ?? "",
    publicEndpoint: source?.publicEndpoint ?? "",
    addressingStyle: source?.addressingStyle ?? STORAGE_ADDRESSING_STYLE.PATH,
    bucket: source?.bucket ?? "",
    region: source?.region ?? "us-east-1",
    prefix: source?.prefix ?? "workbench",
    accessKey: "",
    secretKey: "",
    enabled: source?.enabled ?? true,
  }
}

type InputName = keyof typeof storageInputSchema.shape

/** 编辑连接草稿，按需展开高级字段，并在切换已使用的存储位置前确认。 */
export function ConnectionDialog({
  source,
  onClose,
}: {
  source?: StorageConnection
  onClose: () => void
}) {
  const id = useId()
  const [current, setCurrent] = useState(source)
  const initial = connectionDraft(current)
  const [form, setForm] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [failure, setFailure] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [touched, setTouched] = useState<Partial<Record<InputName, boolean>>>(
    {}
  )
  const [confirmTarget, setConfirmTarget] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [copied, setCopied] = useState("")
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [selected, setSelected] = useState<StorageProviderPreset | null>(null)
  const [drafts, setDrafts] = useState(
    () =>
      new Map<
        StorageProviderPreset | null,
        ReturnType<typeof connectionDraft>
      >()
  )
  const dirty =
    drafts.size > 0 ||
    (Object.keys(initial) as (keyof typeof form)[]).some(
      (key) => form[key] !== initial[key]
    )
  // 手动选择是新增表单的唯一来源。自建地址无法可靠地反推出服务商。
  const activeProvider = current
    ? detectStorageProvider(current.endpoint)
    : selected
  const validation = storageInputSchema.safeParse(form)
  const errors: Partial<Record<InputName, string>> = {}
  for (const issue of validation.error?.issues ?? []) {
    errors[issue.path[0] as InputName] ??= issue.message
  }
  if (current && !form.name.trim()) errors.name = "请输入连接名称"
  const needsKeys = !current || Boolean(form.accessKey || form.secretKey)
  if (needsKeys) {
    if (!form.accessKey.trim()) errors.accessKey = "请输入 Access Key"
    if (!form.secretKey.trim()) errors.secretKey = "请输入 Secret Key"
  }
  const previewUrl =
    !errors.endpoint && !errors.bucket && !errors.prefix
      ? formatEndpointPreview(
          form.endpoint,
          form.bucket,
          form.prefix,
          form.addressingStyle
        )
      : ""

  /** 切回服务商时恢复该服务商的地址和密钥，避免将凭证误发到另一个服务。 */
  function chooseProvider(next: StorageProviderPreset | null) {
    if (next === selected) return
    setDrafts(new Map(drafts).set(selected, form))
    const draft = drafts.get(next) ?? {
      ...initial,
      endpoint: next?.endpoint ?? initial.endpoint,
      region: next?.region ?? initial.region,
      addressingStyle: next?.addressingStyle ?? initial.addressingStyle,
    }
    setSelected(next)
    setForm({
      ...draft,
      name: form.name,
      bucket: form.bucket,
      prefix: form.prefix,
      enabled: form.enabled,
    })
    setShowSecret(false)
    setTouched({})
    setSubmitted(false)
    setFailure("")
  }

  /** 恢复表单时同步清除各服务商的草稿、凭证明文和校验提示。 */
  function reset(next: StorageConnection | undefined) {
    setCurrent(next)
    setForm(connectionDraft(next))
    setDrafts(new Map())
    setSelected(null)
    setShowAdvanced(false)
    setShowSecret(false)
    setCopied("")
    setTouched({})
    setSubmitted(false)
    setConflict(false)
    setFailure("")
  }

  /** 更新遇到版本冲突后，整份加载新配置，避免仅刷新版本号覆盖他人改动。 */
  async function reload() {
    setBusy(true)
    try {
      await loadAssets(true)
      const latest = getAssets().overview.connections.find(
        (item) => item.id === current?.id
      )
      if (!latest || latest.version === current?.version) {
        setFailure("未获取到新版本，请重新加载或关闭后重试。")
        return
      }
      reset(latest)
    } finally {
      setBusy(false)
    }
  }

  /** 先定位无效字段，仅当服务端发现目标下已有对象时，再由用户确认切换。 */
  async function save(confirmed = false) {
    if (busy) return
    setSubmitted(true)
    // 按可见的表单顺序聚焦错误，先展开可能包含无效输入的高级设置。
    const first = (
      [
        "endpoint",
        "bucket",
        "name",
        "accessKey",
        "secretKey",
        "region",
        "prefix",
        "publicEndpoint",
      ] as const
    ).find((key) => errors[key])
    if (!validation.success || first) {
      if (errors.region || errors.prefix || errors.publicEndpoint)
        setShowAdvanced(true)
      requestAnimationFrame(() =>
        document.getElementById(`${id}-${first}`)?.focus()
      )
      return
    }
    setBusy(true)
    setFailure("")
    try {
      const saved = await saveAssetConnection(
        {
          ...form,
          ...validation.data,
          name: validation.data.name || validation.data.bucket,
          version: current?.version,
          ...(confirmed && { confirmTargetChange: true }),
        },
        current?.id
      )
      onClose()
      if (saved.enabled) {
        toast.promise(testAssetConnection(saved.id), {
          position: "top-center",
          loading: "已保存，正在检查连接…",
          success: "已保存，连接检查通过",
          error: (error: unknown) =>
            "已保存，" +
            (error instanceof Error ? error.message : "连接检查失败"),
        })
      } else {
        toast.success("存储连接已保存", { position: "top-center" })
      }
    } catch (error) {
      if (
        error instanceof AssetApiError &&
        error.status === 412 &&
        current &&
        !confirmed
      ) {
        setConfirmTarget(true)
        return
      }
      setConflict(error instanceof AssetApiError && error.status === 409)
      setFailure(
        error instanceof Error ? error.message : "保存连接失败，请重试"
      )
    } finally {
      if (confirmed) setConfirmTarget(false)
      setBusy(false)
    }
  }

  /** 绑定连接字段，仅在输入有误时显示行内提示。 */
  function input(
    name: InputName,
    label: string,
    Icon: LucideIcon,
    placeholder: string
  ) {
    const fieldId = `${id}-${name}`
    const error = (submitted || touched[name]) && errors[name]
    const secret = name === "secretKey"
    const url = name === "endpoint" || name === "publicEndpoint"
    const required =
      name === "accessKey" || secret
        ? needsKeys
        : name === "name"
          ? Boolean(current)
          : name !== "region" && name !== "publicEndpoint"
    return (
      <Field data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={fieldId} className="gap-1">
          {label}
          {required && (
            <span aria-hidden="true" className="text-destructive">
              *
            </span>
          )}
        </FieldLabel>
        <InputGroup>
          <InputGroupAddon align="inline-start">
            <Icon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            id={fieldId}
            type={secret && !showSecret ? "password" : url ? "url" : "text"}
            value={form[name]}
            placeholder={placeholder}
            autoComplete={secret ? "new-password" : "off"}
            spellCheck={false}
            disabled={busy}
            required={required}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${fieldId}-error` : undefined}
            onBlur={() => {
              if (form[name] !== initial[name])
                setTouched((prev) => ({ ...prev, [name]: true }))
            }}
            onChange={(event) => {
              setForm({ ...form, [name]: event.target.value })
              if (!conflict) setFailure("")
            }}
          />
          {current &&
            !secret &&
            name !== "accessKey" &&
            form[name] !== initial[name] && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={`还原${label}`}
                  title={initial[name] ? `还原为 ${initial[name]}` : "还原为空"}
                  onClick={() => {
                    setForm({ ...form, [name]: initial[name] })
                    if (!conflict) setFailure("")
                    document.getElementById(fieldId)?.focus()
                  }}
                >
                  <RotateCcwIcon aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          {secret && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                type="button"
                size="icon-xs"
                aria-label={showSecret ? "隐藏 Secret Key" : "显示 Secret Key"}
                onClick={() => setShowSecret((prev) => !prev)}
              >
                {showSecret ? (
                  <EyeOffIcon aria-hidden="true" />
                ) : (
                  <EyeIcon aria-hidden="true" />
                )}
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        {error && <FieldError id={`${fieldId}-error`}>{error}</FieldError>}
      </Field>
    )
  }

  /** 关闭按钮、遮罩、Esc 和取消共用未保存更改的确认。 */
  function close() {
    if (busy) return
    if (dirty) setDiscard(true)
    else onClose()
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-xl"
        >
          <DialogHeader>
            <div className="flex items-center gap-2 pr-6">
              <DialogTitle>
                {source ? "管理存储连接" : "添加存储连接"}
              </DialogTitle>
              <Popover>
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="填写帮助"
                      className="text-muted-foreground"
                    />
                  }
                >
                  <CircleHelpIcon aria-hidden="true" />
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="max-w-[calc(100vw-2rem)]"
                >
                  <PopoverTitle>
                    {activeProvider?.label ?? "S3"} 连接
                  </PopoverTitle>
                  <p>
                    {activeProvider?.endpointHint ??
                      "填写 S3 API 地址，不含桶名和路径。"}
                  </p>
                  <p>
                    {current
                      ? "密钥留空可沿用原凭证，更换时请同时填写两项。"
                      : (activeProvider?.keyHint ??
                        "在服务商控制台创建可读写该桶的访问密钥。")}
                  </p>
                </PopoverContent>
              </Popover>
            </div>
          </DialogHeader>

          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!conflict) void save()
            }}
            noValidate
            aria-busy={busy}
            className="flex min-h-0 min-w-0 flex-col gap-3"
          >
            {/* 为开关向外扩展的点击区域留出空间，避免触发双向滚动。 */}
            <div className="-mx-3 flex min-h-0 flex-col gap-4 overflow-y-auto px-3 pt-1 pb-2">
              {!current && (
                <div
                  role="group"
                  aria-label="存储服务商"
                  className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1.45fr_1fr_1.25fr_1fr]"
                >
                  {[...STORAGE_PROVIDER_PRESETS, null].map((preset) => {
                    const BrandIcon = preset?.icon ?? CloudIcon
                    return (
                      <Button
                        key={preset?.id ?? "custom"}
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-pressed={selected === preset}
                        disabled={busy}
                        onClick={() => chooseProvider(preset)}
                        className={cn(
                          "min-w-0 text-xs aria-pressed:border-foreground aria-pressed:bg-muted dark:aria-pressed:border-foreground",
                          !preset && "col-span-2 sm:col-span-1"
                        )}
                      >
                        <BrandIcon aria-hidden="true" />
                        {preset?.label ?? "自定义"}
                      </Button>
                    )
                  })}
                </div>
              )}

              {input(
                "endpoint",
                "S3 Endpoint",
                ServerIcon,
                selected && "example" in selected
                  ? selected.example
                  : (activeProvider?.endpoint ?? "https://s3.example.com")
              )}
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                {input("bucket", "存储桶", HardDriveIcon, "my-files")}
                {input(
                  "name",
                  "显示名称",
                  TagIcon,
                  current
                    ? "输入连接名称"
                    : form.bucket.trim() || "默认使用桶名"
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {input(
                  "accessKey",
                  "Access Key",
                  KeyRoundIcon,
                  current ? "留空不变" : "访问密钥 ID"
                )}
                {input(
                  "secretKey",
                  "Secret Key",
                  LockIcon,
                  current ? "留空不变" : "访问密钥"
                )}
              </div>
              <div className="border-t pt-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-expanded={showAdvanced}
                    aria-controls={`${id}-advanced`}
                    onClick={() => setShowAdvanced(!showAdvanced)}
                    className="flex min-w-0 items-center gap-2 text-left text-sm font-medium transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <ChevronDownIcon
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                        showAdvanced && "rotate-180"
                      )}
                      aria-hidden="true"
                    />
                    <span className="shrink-0">高级设置</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <FieldLabel
                      htmlFor={`${id}-enabled`}
                      className="cursor-pointer"
                    >
                      启用连接
                    </FieldLabel>
                    <Switch
                      id={`${id}-enabled`}
                      checked={form.enabled}
                      disabled={busy}
                      onCheckedChange={(enabled) =>
                        setForm({ ...form, enabled })
                      }
                    />
                  </div>
                </div>
                <div
                  id={`${id}-advanced`}
                  inert={!showAdvanced}
                  className={cn(
                    "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                    showAdvanced
                      ? "grid-rows-[1fr] opacity-100"
                      : "grid-rows-[0fr] opacity-0"
                  )}
                >
                  <div className="min-h-0 overflow-hidden">
                    <div className="flex flex-col gap-3 px-1 pt-4 pb-1">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {input("region", "Region", GlobeIcon, "us-east-1")}
                        {input(
                          "prefix",
                          "管理前缀",
                          FolderTreeIcon,
                          "workbench"
                        )}
                      </div>
                      <Field>
                        <FieldLabel>寻址方式</FieldLabel>
                        <div
                          role="group"
                          aria-label="寻址方式"
                          className="grid grid-cols-2 gap-1 rounded-lg bg-muted/75 p-1"
                        >
                          {ADDRESSING_OPTIONS.map(
                            ({ value, label, example }) => {
                              const active = form.addressingStyle === value
                              return (
                                <button
                                  key={value}
                                  type="button"
                                  aria-pressed={active}
                                  disabled={busy}
                                  onClick={() =>
                                    setForm((current) => ({
                                      ...current,
                                      addressingStyle: value,
                                    }))
                                  }
                                  className={cn(
                                    "relative flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                    active
                                      ? "font-medium text-foreground"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  {active && (
                                    <motion.span
                                      layoutId="conn-addressing-pill"
                                      transition={PILL_SPRING}
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-xs ring-1 ring-border/60"
                                    />
                                  )}
                                  <span className="relative z-10">{label}</span>
                                  <span className="relative z-10 hidden font-mono text-muted-foreground sm:inline">
                                    {example}
                                  </span>
                                </button>
                              )
                            }
                          )}
                        </div>
                      </Field>

                      {previewUrl && (
                        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                          <code className="min-w-0 flex-1 select-all break-all">
                            {previewUrl}
                          </code>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label="复制请求地址"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(previewUrl)
                                setCopied(previewUrl)
                                window.setTimeout(() => setCopied(""), 1600)
                              } catch {
                                toast.error("复制失败，请选中地址手动复制", {
                                  position: "top-center",
                                })
                              }
                            }}
                          >
                            {copied === previewUrl ? (
                              <CheckIcon aria-hidden="true" />
                            ) : (
                              <CopyIcon aria-hidden="true" />
                            )}
                            <span role="status" className="sr-only">
                              {copied === previewUrl ? "已复制请求地址" : ""}
                            </span>
                          </Button>
                        </div>
                      )}
                      {input(
                        "publicEndpoint",
                        "公开访问端点",
                        Link2Icon,
                        "可选"
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            {failure && (
              <Alert variant="destructive">
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            )}
            <DialogFooter className="flex-row items-center justify-end">
              {dirty && !conflict && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="mr-auto"
                  disabled={busy}
                  onClick={() => reset(current)}
                >
                  <RotateCcwIcon aria-hidden="true" />
                  还原全部
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={close}
              >
                取消
              </Button>
              {conflict ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void reload()}
                >
                  <RefreshCwIcon aria-hidden="true" />
                  放弃更改并重载
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="sm"
                  disabled={busy || (!!current && !dirty)}
                >
                  {busy && <Spinner aria-hidden="true" />}
                  {busy ? "保存中…" : "保存连接"}
                </Button>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={confirmTarget || discard}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setConfirmTarget(false)
            setDiscard(false)
          }
        }}
      >
        <AlertDialogContent
          aria-busy={busy}
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {discard ? "放弃未保存的更改？" : "确认切换存储位置？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {discard
                ? "关闭后，本次修改将不会保存。"
                : "切换不会迁移已有文件。请确认新位置能按原路径访问这些文件，否则切换后可能无法打开。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmTarget && (
            <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2 text-sm">
              <dt className="text-muted-foreground">原位置</dt>
              <dd className="flex flex-col gap-1 font-mono text-xs [overflow-wrap:anywhere]">
                <span>{initial.endpoint}</span>
                <span>Bucket · {initial.bucket}</span>
              </dd>
              <dt className="text-muted-foreground">新位置</dt>
              <dd className="flex flex-col gap-1 font-mono text-xs [overflow-wrap:anywhere]">
                <span>{form.endpoint.trim()}</span>
                <span>Bucket · {form.bucket.trim()}</span>
              </dd>
            </dl>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={busy}>
              继续编辑
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant={discard ? "destructive" : "default"}
              disabled={busy}
              onClick={() => (discard ? onClose() : void save(true))}
            >
              {discard ? "放弃更改" : busy ? "保存中…" : "确认切换"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
