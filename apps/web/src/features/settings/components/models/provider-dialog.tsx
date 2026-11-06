import { useId, useState, type FormEvent } from "react"
import {
  CableIcon,
  CheckIcon,
  CircleAlertIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderCircleIcon,
  XIcon,
} from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  MODEL_PROVIDER_TYPES,
  MODEL_PROTOCOLS,
  providerDraftSchema,
  type ModelConnectionInput,
  type ModelProvider,
  type ModelProviderDraft,
} from "../../model-settings"
import type { ConnectionStatus } from "./provider-card"
import { ProviderIcon } from "./provider-icon"

export type ProviderFields = Pick<
  ModelProviderDraft,
  "name" | "type" | "protocol" | "baseUrl" | "apiKey"
>
const fieldsSchema = providerDraftSchema.pick({
  name: true,
  type: true,
  protocol: true,
  baseUrl: true,
  apiKey: true,
})

/** 编辑连接时密钥始终留空；更改目标地址必须重录密钥，失败保留草稿。 */
export function ProviderDialog({
  provider,
  busy,
  saving,
  testing,
  ready,
  connection,
  onClose,
  onSave,
  onTest,
}: {
  provider: ModelProvider | null
  busy: boolean
  saving: boolean
  testing: boolean
  ready: boolean
  connection: ConnectionStatus
  onClose: () => void
  onSave: (fields: ProviderFields, status: ConnectionStatus) => Promise<boolean>
  onTest: (input: ModelConnectionInput) => Promise<boolean | null>
}) {
  const id = useId()
  const [type, setType] = useState<ModelProviderDraft["type"]>(
    provider?.type ?? "deepseek"
  )
  const [protocol, setProtocol] = useState<ModelProviderDraft["protocol"]>(
    provider?.protocol ?? "openai-completions"
  )
  const [name, setName] = useState(provider?.name ?? "DeepSeek")
  const [baseUrl, setBaseUrl] = useState(
    provider?.baseUrl ?? "https://api.deepseek.com/v1"
  )
  const [apiKey, setApiKey] = useState("")
  const [visible, setVisible] = useState(false)
  const [customName, setCustomName] = useState(false)
  const [customUrl, setCustomUrl] = useState(false)
  const [tested, setTested] = useState(connection)
  const [errors, setErrors] = useState<
    Partial<Record<keyof ProviderFields, string>>
  >({})
  const needsKey =
    !provider?.configured ||
    baseUrl.trim().replace(/\/+$/, "") !== provider.baseUrl
  const missingKey = needsKey && !apiKey.trim()
  const keyError = provider?.configured
    ? "更改接口地址后，请重新输入 API Key"
    : "请填写 API Key"

  /** 字段错误原位展示；空密钥只在已配置且目标地址未变时表示保留。 */
  const readFields = () => {
    const result = fieldsSchema.safeParse({
      type,
      protocol,
      name,
      baseUrl,
      apiKey,
    })
    const nextErrors: Partial<Record<keyof ProviderFields, string>> = {}
    if (!result.success)
      for (const issue of result.error.issues)
        nextErrors[issue.path[0] as keyof ProviderFields] ??= issue.message
    if (missingKey) nextErrors.apiKey = keyError
    setErrors(nextErrors)
    return result.success && !missingKey ? result.data : null
  }
  /** 只有服务端确认保存后，才清空密钥草稿并关闭弹窗。 */
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !ready) return
    const fields = readFields()
    if (fields && (await onSave(fields, tested))) {
      setApiKey("")
      onClose()
    }
  }
  /** 测试结果绑定当前草稿，更改目标或凭据后重新验证。 */
  const test = async () => {
    if (busy || !ready) return
    const fields = readFields()
    if (!fields) return
    setTested("untested")
    const result = await onTest({
      providerId: provider?.id,
      type: fields.type,
      protocol: fields.protocol,
      baseUrl: fields.baseUrl,
      apiKey: fields.apiKey,
    })
    if (result !== null) setTested(result ? "connected" : "error")
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        className="model-settings-overlay max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        aria-describedby={undefined}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{provider ? "配置服务商" : "添加服务商"}</DialogTitle>
        </DialogHeader>
        {!busy && (
          <DialogClose
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="absolute top-2 right-2"
                aria-label="关闭"
              />
            }
          >
            <XIcon aria-hidden />
          </DialogClose>
        )}
        <form
          onSubmit={(event) => void submit(event)}
          noValidate
          className="flex min-w-0 flex-col gap-4"
        >
          <Field>
            <FieldLabel htmlFor={`${id}-type`}>服务商类型</FieldLabel>
            <Select
              items={MODEL_PROVIDER_TYPES}
              value={type}
              modal={false}
              disabled={busy}
              onValueChange={(value) => {
                if (!value) return
                setType(value)
                setTested("untested")
                setErrors({})
                setCustomName(false)
                setCustomUrl(false)
                const preset = MODEL_PROVIDER_TYPES.find(
                  (option) => option.value === value
                )!
                setName(value === "compatible" ? "" : preset.label)
                setBaseUrl(preset.baseUrl)
                setProtocol(preset.protocol)
              }}
            >
              <SelectTrigger id={`${id}-type`} className="w-full">
                <SelectValue>
                  <ProviderIcon type={type} />
                  {
                    MODEL_PROVIDER_TYPES.find((option) => option.value === type)
                      ?.label
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent
                side="top"
                alignItemWithTrigger={false}
                collisionAvoidance={{
                  side: "none",
                  align: "shift",
                  fallbackAxisSide: "none",
                }}
                className="model-settings-overlay"
              >
                <SelectGroup>
                  {MODEL_PROVIDER_TYPES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      <ProviderIcon type={option.value} />
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-protocol`}>接口协议</FieldLabel>
            <Select
              items={MODEL_PROTOCOLS}
              value={protocol}
              modal={false}
              disabled={busy}
              onValueChange={(value) => {
                if (!value) return
                setProtocol(value)
                setTested("untested")
              }}
            >
              <SelectTrigger id={`${id}-protocol`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                side="top"
                alignItemWithTrigger={false}
                collisionAvoidance={{
                  side: "none",
                  align: "shift",
                  fallbackAxisSide: "none",
                }}
                className="model-settings-overlay"
              >
                <SelectGroup>
                  {MODEL_PROTOCOLS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field data-invalid={Boolean(errors.name)}>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor={`${id}-name`}>名称</FieldLabel>
              {type !== "compatible" && !customName && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={busy}
                  onClick={() => setCustomName(true)}
                >
                  自定义显示名
                </Button>
              )}
            </div>
            <Input
              id={`${id}-name`}
              placeholder="请输入服务商名称"
              maxLength={80}
              value={name}
              disabled={busy}
              readOnly={type !== "compatible" && !customName}
              required
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? `${id}-name-error` : undefined}
              onChange={(event) => {
                setName(event.target.value)
                setErrors((current) => ({ ...current, name: undefined }))
              }}
            />
            <FieldError id={`${id}-name-error`}>{errors.name}</FieldError>
          </Field>
          <Field data-invalid={Boolean(errors.baseUrl)}>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor={`${id}-url`}>接口地址</FieldLabel>
              {type !== "compatible" && !customUrl && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={busy}
                  onClick={() => setCustomUrl(true)}
                >
                  修改接口地址
                </Button>
              )}
            </div>
            <Input
              id={`${id}-url`}
              type="url"
              placeholder="https://api.example.com/v1"
              maxLength={2048}
              value={baseUrl}
              disabled={busy}
              readOnly={type !== "compatible" && !customUrl}
              required
              aria-invalid={Boolean(errors.baseUrl)}
              aria-describedby={`${id}-url-hint${errors.baseUrl ? ` ${id}-url-error` : ""}`}
              onChange={(event) => {
                setBaseUrl(event.target.value)
                setTested("untested")
                setErrors((current) => ({
                  ...current,
                  baseUrl: undefined,
                  apiKey: undefined,
                }))
              }}
            />
            <p id={`${id}-url-hint`} className="text-xs text-muted-foreground">
              填写 Base URL，无需填写 /chat/completions、/responses 或
              /messages。
            </p>
            <FieldError id={`${id}-url-error`}>{errors.baseUrl}</FieldError>
          </Field>
          <Field data-invalid={Boolean(errors.apiKey)}>
            <FieldLabel htmlFor={`${id}-key`}>API Key</FieldLabel>
            <InputGroup
              className={
                tested === "error" ? "model-settings-shake" : undefined
              }
            >
              <InputGroupInput
                id={`${id}-key`}
                type={visible ? "text" : "password"}
                autoComplete="new-password"
                placeholder={
                  provider?.configured && !needsKey
                    ? "已配置，留空保留原密钥"
                    : "请输入 API Key"
                }
                maxLength={4096}
                value={apiKey}
                disabled={busy}
                required={needsKey}
                aria-invalid={Boolean(errors.apiKey) || tested === "error"}
                aria-describedby={
                  errors.apiKey
                    ? `${id}-key-error`
                    : tested === "error"
                      ? `${id}-connection-error`
                      : undefined
                }
                onBlur={() => {
                  if (missingKey)
                    setErrors((current) => ({ ...current, apiKey: keyError }))
                }}
                onChange={(event) => {
                  setApiKey(event.target.value)
                  setTested("untested")
                  setErrors((current) => ({ ...current, apiKey: undefined }))
                }}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={visible ? "隐藏 API Key" : "显示 API Key"}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? (
                    <EyeOffIcon aria-hidden />
                  ) : (
                    <EyeIcon aria-hidden />
                  )}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <FieldError id={`${id}-key-error`}>{errors.apiKey}</FieldError>
          </Field>
          <div role="status" aria-live="polite" aria-atomic="true">
            {testing ? (
              <span className="text-xs text-muted-foreground">
                正在测试连接…
              </span>
            ) : tested === "connected" ? (
              <Badge variant="success-light">
                <CheckIcon aria-hidden className="model-settings-reveal" />
                连接正常
              </Badge>
            ) : tested === "error" ? (
              <FieldError
                id={`${id}-connection-error`}
                className="model-settings-reveal flex items-start gap-2"
              >
                <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
                连接失败，请检查 API Key 或接口地址
              </FieldError>
            ) : null}
          </div>
          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="outline"
              disabled={busy || !ready}
              onClick={() => void test()}
            >
              {testing ? (
                <LoaderCircleIcon
                  aria-hidden
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <CableIcon aria-hidden />
              )}
              {testing
                ? "测试中"
                : tested === "error"
                  ? "重试连接"
                  : "测试连接"}
            </Button>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={onClose}
              >
                取消
              </Button>
              <Button
                type="submit"
                variant={tested === "error" ? "link" : "default"}
                disabled={busy || !ready || missingKey}
              >
                {saving ? "保存中" : tested === "error" ? "仍然保存" : "保存"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
