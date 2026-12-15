import { useId, useState, type FormEvent } from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  CloudIcon,
  DatabaseIcon,
  EyeIcon,
  EyeOffIcon,
  FolderTreeIcon,
  GlobeIcon,
  HardDriveIcon,
  KeyRoundIcon,
  Link2Icon,
  LockIcon,
  RefreshCwIcon,
  ServerIcon,
  TagIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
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
import { Field, FieldLabel } from "@/components/ui/field"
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

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const MICRO_SWAP = { duration: 0.15, ease: REVEAL_EASE }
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
  const cleanEndpoint = endpoint.trim().replace(/\/+$/, "")
  const cleanBucket = bucket.trim() || "<bucket>"
  const cleanPrefix = prefix.trim().replace(/^\/+|\/+$/g, "")
  const suffix = cleanPrefix ? `/${cleanPrefix}/` : "/"
  if (!cleanEndpoint) {
    return style === STORAGE_ADDRESSING_STYLE.VIRTUAL
      ? `https://${cleanBucket}.<endpoint>${suffix}`
      : `https://<endpoint>/${cleanBucket}${suffix}`
  }
  if (style === STORAGE_ADDRESSING_STYLE.VIRTUAL) {
    try {
      const parsed = new URL(cleanEndpoint)
      return `${parsed.protocol}//${cleanBucket}.${parsed.host}${suffix}`
    } catch {
      return `${cleanEndpoint} (${cleanBucket})${suffix}`
    }
  }
  return `${cleanEndpoint}/${cleanBucket}${suffix}`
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

/** 凭证仅用于保存，不从接口回填；失败保留草稿供重试。 */
export function ConnectionDialog({
  source,
  onClose,
}: {
  source?: StorageConnection
  onClose: () => void
}) {
  const id = useId()
  const [form, setForm] = useState({
    name: source?.name ?? "",
    endpoint: source?.endpoint ?? "",
    publicEndpoint: source?.publicEndpoint ?? "",
    addressingStyle: (source?.addressingStyle ??
      STORAGE_ADDRESSING_STYLE.PATH) as StorageAddressingStyle,
    bucket: source?.bucket ?? "",
    region: source?.region ?? "us-east-1",
    prefix: source?.prefix ?? "workbench",
    accessKey: "",
    secretKey: "",
    enabled: source?.enabled ?? true,
  })
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(source?.version)
  const [conflict, setConflict] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [showPublicEndpoint, setShowPublicEndpoint] = useState(
    Boolean(source?.publicEndpoint)
  )

  const locked = Boolean(source)
  const activeProvider = detectStorageProvider(form.endpoint)
  const HeaderBrandIcon = activeProvider?.icon ?? null
  const previewUrl = formatEndpointPreview(
    form.endpoint,
    form.bucket,
    form.prefix,
    form.addressingStyle
  )

  const applyPreset = (preset: StorageProviderPreset) => {
    if (locked || busy) return
    setForm((current) => ({
      ...current,
      endpoint: preset.endpoint,
      region: preset.region,
      addressingStyle: preset.addressingStyle,
    }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const result = storageInputSchema.safeParse(form)
    if (!result.success) {
      toast.error(result.error.issues[0]?.message ?? "请检查配置内容")
      return
    }
    setBusy(true)
    try {
      const saved = await saveAssetConnection(
        {
          ...form,
          ...result.data,
          ...(source ? { version } : {}),
        },
        source?.id
      )
      toast.success("存储连接已保存")
      onClose()
      if (saved.enabled)
        void testAssetConnection(saved.id).catch((error: unknown) =>
          toast.error(error instanceof Error ? error.message : "连接检查失败")
        )
    } catch (error) {
      setConflict(error instanceof AssetApiError && error.status === 409)
      toast.error(error instanceof Error ? error.message : "保存连接失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 pr-6">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={activeProvider?.id ?? (source ? "db" : "cloud")}
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={MICRO_SWAP}
                className="inline-flex shrink-0 items-center justify-center"
              >
                {HeaderBrandIcon ? (
                  <HeaderBrandIcon className="size-4" aria-hidden="true" />
                ) : source ? (
                  <DatabaseIcon
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <CloudIcon
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
              </motion.span>
            </AnimatePresence>
            <DialogTitle>
              {source ? "管理存储连接" : "添加存储连接"}
            </DialogTitle>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={form.enabled ? "enabled" : "disabled"}
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={MICRO_SWAP}
                className="inline-flex"
              >
                <Badge
                  variant={form.enabled ? "success-light" : "warning-light"}
                >
                  {form.enabled ? "已启用" : "已停用"}
                </Badge>
              </motion.span>
            </AnimatePresence>
          </div>
        </DialogHeader>

        <form
          onSubmit={(event) => void submit(event)}
          noValidate
          className="flex min-w-0 flex-col gap-4"
        >
          {/* 新建模式：带官方品牌图标的服务商快捷卡片 */}
          {!locked && (
            <div
              role="radiogroup"
              aria-label="选择存储服务商模板"
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            >
              {STORAGE_PROVIDER_PRESETS.map((preset) => {
                const active = activeProvider?.id === preset.id
                const BrandIcon = preset.icon
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    onClick={() => applyPreset(preset)}
                    className={cn(
                      "group relative flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-[color,background-color,border-color,scale] outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transition-none",
                      active
                        ? "border-foreground/30 bg-muted/50"
                        : "border-border bg-card hover:border-foreground/20 hover:bg-muted/30"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="conn-provider-ring"
                        transition={PILL_SPRING}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-lg ring-1 ring-foreground/20"
                      />
                    )}
                    <span className="flex min-w-0 items-center gap-2">
                      <BrandIcon
                        className="size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate text-xs font-medium text-foreground">
                        {preset.label}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border/80 bg-transparent group-hover:border-foreground/30"
                      )}
                    >
                      {active && <CheckIcon className="size-2.5" />}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {/* 基础信息与存储桶 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-name`}>显示名称</FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <TagIcon className="size-3.5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={`${id}-name`}
                  type="text"
                  value={form.name}
                  placeholder="输入连接名称"
                  disabled={busy}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                />
              </InputGroup>
            </Field>

            <Field>
              <FieldLabel htmlFor={`${id}-bucket`}>Bucket</FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <HardDriveIcon className="size-3.5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={`${id}-bucket`}
                  type="text"
                  value={form.bucket}
                  placeholder="输入 Bucket 名称"
                  disabled={busy}
                  readOnly={locked}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      bucket: event.target.value,
                    }))
                  }
                />
                {locked && (
                  <InputGroupAddon align="inline-end">
                    <LockIcon
                      className="size-3 text-muted-foreground/70"
                      aria-hidden="true"
                    />
                  </InputGroupAddon>
                )}
              </InputGroup>
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor={`${id}-endpoint`}>S3 Endpoint</FieldLabel>
            <InputGroup>
              <InputGroupAddon align="inline-start">
                <ServerIcon className="size-3.5" aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                id={`${id}-endpoint`}
                type="url"
                value={form.endpoint}
                placeholder="输入 S3 Endpoint 地址"
                disabled={busy}
                readOnly={locked}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    endpoint: event.target.value,
                  }))
                }
              />
              {locked && (
                <InputGroupAddon align="inline-end">
                  <LockIcon
                    className="size-3 text-muted-foreground/70"
                    aria-hidden="true"
                  />
                </InputGroupAddon>
              )}
            </InputGroup>
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-region`}>Region</FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <GlobeIcon className="size-3.5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={`${id}-region`}
                  type="text"
                  value={form.region}
                  placeholder="输入区域标识"
                  disabled={busy}
                  readOnly={locked}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      region: event.target.value,
                    }))
                  }
                />
              </InputGroup>
            </Field>

            <Field>
              <FieldLabel htmlFor={`${id}-prefix`}>管理前缀</FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <FolderTreeIcon className="size-3.5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={`${id}-prefix`}
                  type="text"
                  value={form.prefix}
                  placeholder="输入管理前缀"
                  disabled={busy}
                  readOnly={locked}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      prefix: event.target.value,
                    }))
                  }
                />
              </InputGroup>
            </Field>
          </div>

          {/* 寻址方式滑动胶囊 + 实时地址预览 */}
          <div className="flex flex-col gap-2">
            <Field>
              <FieldLabel>寻址方式</FieldLabel>
              <div
                role="radiogroup"
                aria-label="寻址方式"
                className="grid grid-cols-2 gap-1 rounded-lg bg-muted/75 p-1"
              >
                {ADDRESSING_OPTIONS.map(({ value, label, example }) => {
                  const active = form.addressingStyle === value
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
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
                })}
              </div>
            </Field>

            <div className="flex min-w-0 items-center gap-2 rounded-md bg-muted/45 px-2.5 py-1.5 text-xs">
              <span className="shrink-0 text-muted-foreground">请求预览</span>
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={previewUrl}
                  initial={{ opacity: 0.6 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0.6 }}
                  transition={MICRO_SWAP}
                  className="min-w-0 flex-1 truncate font-mono text-foreground/85"
                >
                  {previewUrl}
                </motion.span>
              </AnimatePresence>
            </div>
          </div>

          {/* 访问凭证 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-accessKey`}>Access Key</FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <KeyRoundIcon className="size-3.5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={`${id}-accessKey`}
                  type="text"
                  value={form.accessKey}
                  placeholder={source ? "留空保留现有凭证" : "输入 Access Key"}
                  autoComplete="off"
                  disabled={busy}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      accessKey: event.target.value,
                    }))
                  }
                />
              </InputGroup>
            </Field>

            <Field>
              <FieldLabel htmlFor={`${id}-secretKey`}>Secret Key</FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <LockIcon className="size-3.5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={`${id}-secretKey`}
                  type={showSecret ? "text" : "password"}
                  value={form.secretKey}
                  placeholder={source ? "留空保留现有凭证" : "输入 Secret Key"}
                  autoComplete="off"
                  disabled={busy}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      secretKey: event.target.value,
                    }))
                  }
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label={
                      showSecret ? "隐藏 Secret Key" : "显示 Secret Key"
                    }
                    onClick={() => setShowSecret((prev) => !prev)}
                  >
                    {showSecret ? (
                      <EyeOffIcon className="size-3.5" aria-hidden="true" />
                    ) : (
                      <EyeIcon className="size-3.5" aria-hidden="true" />
                    )}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </div>

          {/* 高级选项：可平滑展开的公开访问端点 */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              aria-expanded={showPublicEndpoint}
              onClick={() => setShowPublicEndpoint((prev) => !prev)}
              className="flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                  showPublicEndpoint && "rotate-180"
                )}
                aria-hidden="true"
              />
              <span>公开访问端点（可选）</span>
              {form.publicEndpoint && !showPublicEndpoint && (
                <Badge variant="outline">已填写</Badge>
              )}
            </button>

            <div
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                showPublicEndpoint
                  ? "grid-rows-[1fr] opacity-100"
                  : "pointer-events-none grid-rows-[0fr] opacity-0"
              )}
            >
              <div className="overflow-hidden">
                <Field className="pt-0.5">
                  <InputGroup>
                    <InputGroupAddon align="inline-start">
                      <Link2Icon className="size-3.5" aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                      id={`${id}-publicEndpoint`}
                      type="url"
                      value={form.publicEndpoint}
                      placeholder="留空则由工作台代理传输"
                      disabled={busy || !showPublicEndpoint}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          publicEndpoint: event.target.value,
                        }))
                      }
                    />
                  </InputGroup>
                </Field>
              </div>
            </div>
          </div>

          {/* 启用开关行 */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-muted/30 px-3 py-2">
            <FieldLabel htmlFor={`${id}-enabled`} className="cursor-pointer">
              启用连接
            </FieldLabel>
            <Switch
              id={`${id}-enabled`}
              checked={form.enabled}
              disabled={busy}
              onCheckedChange={(enabled) =>
                setForm((current) => ({
                  ...current,
                  enabled: Boolean(enabled),
                }))
              }
            />
          </div>

          <DialogFooter>
            {conflict && source && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="mr-auto"
                onClick={async () => {
                  await loadAssets()
                  setVersion(
                    getAssets().overview.connections.find(
                      (connection) => connection.id === source.id
                    )?.version
                  )
                  setConflict(false)
                }}
              >
                <RefreshCwIcon className="size-3.5" aria-hidden="true" />
                重载版本
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy && <Spinner className="size-3.5" />}
              {busy ? "保存中…" : "保存连接"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
