import { useEffect, useId, useRef, useState } from "react"
import {
  CircleHelpIcon,
  CopyIcon,
  PencilIcon,
  RotateCcwIcon,
  Undo2Icon,
} from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { modelApi, type ModelDetail } from "../../api/model-api"
import type {
  CatalogRow,
  useProviderCatalog,
} from "../../hooks/use-provider-catalog"
import {
  chatCapabilities,
  providerCapabilities,
  type Capability,
  type CapabilityOption,
} from "../../model/model-capabilities"
import { ProviderIcon } from "./provider-icon"

const limits = [
  { key: "context", label: "上下文长度" },
  { key: "output", label: "最大输出" },
] as const
type EditProps = {
  presetId: string
  row: CatalogRow
  catalog: ReturnType<typeof useProviderCatalog>
  defaults: unknown
  onClose: () => void
}

type Limit = (typeof limits)[number]["key"]

/** 问号与表单控件各自响应操作，触屏点击和键盘激活也可查看说明。 */
function SettingHelp({
  label,
  description,
  hintId,
}: {
  label: string
  description: string
  hintId?: string
}) {
  return (
    <Popover>
      {hintId && (
        <span hidden id={hintId}>
          {description}
        </span>
      )}
      <PopoverTrigger
        openOnHover
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="relative text-muted-foreground"
            aria-label={"查看" + label + "说明"}
          />
        }
      >
        <CircleHelpIcon aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        initialFocus={false}
        className="w-fit max-w-[min(16rem,calc(100vw-2rem))]"
      >
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        <PopoverDescription className="text-xs leading-relaxed text-foreground">
          {description}
        </PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}

/** 名称在标题内编辑，ID 始终保留为只读的服务商标识。 */
function ModelIdentity({
  name,
  modelId,
  presetId,
  disabled,
  onChange,
}: {
  name: string
  modelId: string
  presetId: string
  disabled: boolean
  onChange: (name: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const rename = useRef<HTMLButtonElement>(null)
  /** 复制原始模型 ID，不复制用户设置的别名。 */
  async function copyId() {
    try {
      await navigator.clipboard.writeText(modelId)
      toast.success("已复制模型 ID")
    } catch {
      toast.error("无法访问剪贴板，请手动复制模型 ID")
    }
  }
  return (
    <div className="flex min-w-0 items-center gap-3 pr-8">
      <ProviderIcon presetId={presetId} modelId={modelId} className="size-10" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {editing ? (
          <Input
            autoFocus
            aria-label="显示名称"
            placeholder="填写模型显示名称"
            required
            maxLength={100}
            value={name}
            disabled={disabled}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => {
              if (name.trim()) setEditing(false)
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!name.trim()) return
              setEditing(false)
              requestAnimationFrame(() => rename.current?.focus())
            }}
          />
        ) : (
          <button
            type="button"
            ref={rename}
            className="group/name flex min-h-8 max-w-full min-w-0 cursor-pointer items-center gap-2 self-start rounded-sm text-left text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            title={name}
            aria-label="修改显示名称"
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            <span className="truncate">{name}</span>
            <PencilIcon
              className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/name:text-foreground"
              aria-hidden="true"
            />
          </button>
        )}
        <div className="flex min-w-0 items-center gap-1 text-muted-foreground">
          <DialogDescription
            title={modelId}
            className="truncate font-mono text-xs"
          >
            {modelId}
          </DialogDescription>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title="复制模型 ID"
            aria-label="复制模型 ID"
            onClick={copyId}
          >
            <CopyIcon aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  )
}

/** 使用当前配置和服务商默认值作为滑块参考范围，仍允许键盘精确输入更大的数值。 */
function TokenLimit({
  label,
  value,
  saved,
  inherited,
  invalid,
  disabled,
  onChange,
}: {
  label: string
  value: string
  saved?: number | null
  inherited: unknown
  invalid: boolean
  disabled: boolean
  onChange: (value: string) => void
}) {
  const id = useId()
  const fallback = typeof inherited === "number" ? inherited : undefined
  const reference = Math.max(fallback ?? 0, saved ?? 0)
  const current = value.trim() ? Number(value) : fallback
  // 手动输入超出参考范围后，拖动时保持刻度稳定。
  const [manualMax, setManualMax] = useState(0)
  const max = Math.max(reference, manualMax, invalid ? 0 : (current ?? 0))
  const canSlide = reference > 1 && current !== undefined && !invalid
  return (
    <div className="flex min-w-0 flex-col gap-2 sm:gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Label htmlFor={id}>{label}</Label>
          <SettingHelp
            label={label}
            hintId={id + "-hint"}
            description={
              fallback
                ? "留空时跟随服务商，默认 " +
                  fallback.toLocaleString() +
                  " tokens。"
                : "留空时跟随服务商。服务商未指定默认值。"
            }
          />
        </div>
        <div className="flex items-center gap-1">
          {value !== "" && (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={label + "恢复默认"}
              title="恢复默认"
              disabled={disabled}
              onClick={() => {
                setManualMax(0)
                onChange("")
              }}
            >
              <RotateCcwIcon aria-hidden="true" />
            </Button>
          )}
          <Input
            id={id}
            className="w-28 text-right tabular-nums"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            aria-invalid={invalid}
            aria-describedby={id + (invalid ? "-error" : "-hint")}
            disabled={disabled}
            placeholder={fallback?.toLocaleString() ?? "服务商默认"}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => setManualMax(invalid ? 0 : (current ?? 0))}
          />
        </div>
      </div>
      {reference > 1 && (
        <Slider
          min={1}
          max={max}
          value={[canSlide ? current : 1]}
          disabled={disabled || !canSlide}
          aria-label={"调整" + label}
          aria-valuetext={
            canSlide ? current.toLocaleString() + " tokens" : "未设置"
          }
          onValueChange={(next) =>
            onChange(String(typeof next === "number" ? next : next[0]))
          }
        />
      )}
      {invalid && (
        <span
          id={id + "-error"}
          role="alert"
          className="text-xs text-destructive"
        >
          {label}应为正整数
        </span>
      )}
    </div>
  )
}

/** 只把用户改过的字段发给服务端，清空上限表示恢复继承。 */
function ModelForm({
  presetId,
  row,
  original,
  catalog,
  defaults,
  onClose,
  onUndo,
}: EditProps & { original?: ModelDetail; onUndo: () => void }) {
  const id = useId()
  const config = original?.config ?? row.config
  const initialName =
    original && original.name !== row.saved?.name ? original.name : row.name
  const [name, setName] = useState(initialName)
  const initialLimits = {
    context: String(config.limits?.context ?? ""),
    output: String(config.limits?.output ?? ""),
  }
  const [values, setValues] = useState(initialLimits)
  const [changes, setChanges] = useState<Partial<Record<Capability, boolean>>>(
    {}
  )
  const [error, setError] = useState("")
  const draft = !original && catalog.draftOnly
  const { saving } = catalog
  // 只读原始能力，不使用对话选择器推断的推理档位。
  const initial = {
    ...row.config.capabilities,
    ...config.capabilities,
    // 未显式关闭时，聊天运行时使用流式输出。工具和视觉能力仅采用已声明值。
    streaming: config.capabilities?.streaming ?? true,
    tools: config.capabilities?.tools ?? row.config.capabilities?.tools,
    vision:
      config.capabilities?.vision ??
      config.modalities?.input?.includes("image") ??
      row.config.capabilities?.vision,
  }
  const patch: Partial<Record<Limit, number | null>> = {}
  const invalidLimits = new Set<Limit>()
  for (const { key } of limits) {
    const value = values[key].trim()
    if (
      value &&
      (!/^\d+$/.test(value) ||
        !Number.isSafeInteger(Number(value)) ||
        Number(value) < 1)
    ) {
      invalidLimits.add(key)
      continue
    }
    const next = value ? Number(value) : null
    if (next !== (config.limits?.[key] ?? null)) patch[key] = next
  }
  const changedLimits = Object.keys(patch).length > 0
  const changedCaps = Object.keys(changes).length > 0
  const changeCount =
    Object.keys(patch).length +
    Object.keys(changes).length +
    Number(name.trim() !== initialName)
  const invalid = invalidLimits.size > 0
  const dirty = changeCount > 0 || invalid
  const verify = !draft && (!original || changedLimits)
  /** 未声明使用混合态，用户没有点过的选项不写入配置。 */
  function renderCapability({
    key,
    icon: Icon,
    label,
    color,
    description,
  }: CapabilityOption) {
    const current = changes[key] ?? initial[key]
    return (
      <div key={key} className="relative flex min-w-0 items-center gap-1 py-2">
        <Label
          htmlFor={id + key}
          className="cursor-pointer leading-5 after:absolute after:inset-0"
        >
          <Icon aria-hidden="true" className={cn("size-4 shrink-0", color)} />
          {label}
        </Label>
        <SettingHelp
          label={label}
          description={description}
          hintId={id + key + "-description"}
        />
        {current == null && (
          <span className="pointer-events-none text-xs text-muted-foreground">
            未声明
          </span>
        )}
        <Checkbox
          id={id + key}
          className="ml-auto"
          aria-describedby={id + key + "-description"}
          checked={current === true}
          indeterminate={current == null}
          disabled={saving}
          onCheckedChange={(checked) => {
            const next = { ...changes }
            if (checked === initial[key]) delete next[key]
            else next[key] = checked
            setChanges(next)
            setError("")
          }}
        />
      </div>
    )
  }
  /** 保留目录模型的协议和扩展项，已有记录由后端递归合并增量。 */
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!dirty || !name.trim() || invalid || saving) return
    setError("")
    const result = await catalog.editModel(
      {
        modelId: row.modelId,
        name:
          name.trim() === initialName && original ? original.name : name.trim(),
        config: {
          ...(!original && config),
          ...(changedLimits && {
            limits: { ...(!original && config.limits), ...patch },
          }),
          ...(changedCaps && {
            capabilities: { ...(!original && config.capabilities), ...changes },
          }),
        },
      },
      original
    )
    if (result) setError(result)
    else onClose()
  }
  return (
    <form
      onSubmit={submit}
      className="flex min-h-0 min-w-0 flex-col gap-3 sm:gap-4"
    >
      <ModelIdentity
        name={name}
        modelId={row.modelId}
        presetId={presetId}
        disabled={saving}
        onChange={(value) => {
          setName(value)
          setError("")
        }}
      />
      <div className="-mx-3 flex min-h-0 min-w-0 flex-col gap-3 overflow-x-hidden overflow-y-auto border-y px-3 py-3 sm:gap-4 sm:py-4">
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-6">
          <section
            aria-labelledby={id + "-capabilities"}
            className="flex min-w-0 flex-col gap-1 sm:gap-3"
          >
            <h3 id={id + "-capabilities"} className="text-sm font-semibold">
              对话设置
            </h3>
            <div className="flex flex-col divide-y">
              {chatCapabilities.map(renderCapability)}
            </div>
          </section>
          <section
            aria-labelledby={id + "-limits"}
            className="flex min-w-0 flex-col gap-3 border-t pt-3 sm:gap-6 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6"
          >
            <h3 id={id + "-limits"} className="text-sm font-semibold">
              Token 上限
            </h3>
            {limits.map(({ key, label }) => (
              <TokenLimit
                key={key}
                label={label}
                value={values[key]}
                saved={config.limits?.[key]}
                inherited={
                  defaults && typeof defaults === "object"
                    ? (defaults as Record<string, unknown>)[key]
                    : undefined
                }
                disabled={saving}
                invalid={invalidLimits.has(key)}
                onChange={(value) => {
                  setValues({ ...values, [key]: value })
                  setError("")
                }}
              />
            ))}
          </section>
        </div>
        <section
          aria-labelledby={id + "-provider"}
          className="flex flex-col gap-2 border-t pt-3"
        >
          <div className="flex items-center gap-1">
            <h3 id={id + "-provider"} className="text-sm font-semibold">
              扩展能力
            </h3>
            <SettingHelp
              label="扩展能力"
              description="仅在列表中标记支持情况，不改变请求参数。"
            />
          </div>
          <div className="grid divide-y sm:grid-cols-3 sm:gap-5 sm:divide-y-0">
            {providerCapabilities.map(renderCapability)}
          </div>
        </section>
      </div>
      {(!name.trim() || error) && (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {!name.trim() ? "请填写显示名称" : error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {(dirty || draft || verify) && (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs text-muted-foreground max-sm:basis-full">
            {dirty && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={saving}
                onClick={onUndo}
              >
                <Undo2Icon aria-hidden="true" />
                撤销更改
              </Button>
            )}
            <span role="status">
              {draft
                ? "暂存到当前页面，启用时保存。"
                : verify
                  ? "保存时会调用模型验证文本生成。"
                  : invalid
                    ? "请检查输入"
                    : "已修改 " + changeCount + " 项"}
            </span>
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <DialogClose
            render={
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={saving}
              />
            }
          >
            取消
          </DialogClose>
          <Button
            type="submit"
            size="sm"
            disabled={saving || invalid || !name.trim() || !dirty}
          >
            {saving && <Spinner aria-hidden="true" />}
            {saving
              ? "保存中"
              : error
                ? "重试"
                : draft
                  ? "应用"
                  : verify
                    ? "保存并验证"
                    : "保存"}
          </Button>
        </div>
      </div>
    </form>
  )
}

/** 按需读取已保存模型的完整配置，关闭弹窗立即取消未完成的读取。 */
export function ModelSettingsDialog({
  row,
  catalog,
  defaults,
  onClose,
  presetId,
  trigger,
}: EditProps & { trigger: HTMLButtonElement }) {
  const [original, setOriginal] = useState<ModelDetail>()
  const [failure, setFailure] = useState("")
  // 重建表单同时重置改名模式和滑块范围，复用已读取的模型详情。
  const [revision, setRevision] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const savedId = row.saved?.id
  useEffect(() => {
    if (!savedId) return
    const controller = new AbortController()
    void modelApi
      .model(savedId, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) setOriginal(detail)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(error instanceof Error ? error.message : "读取模型失败")
      })
    return () => controller.abort()
  }, [savedId, attempt])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !catalog.saving) onClose()
      }}
    >
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-x-hidden overflow-y-auto sm:max-w-[min(48rem,calc(100%-2rem))]"
        finalFocus={() => (trigger.isConnected ? trigger : true)}
        showCloseButton={!catalog.saving}
      >
        <DialogTitle className="sr-only">编辑模型</DialogTitle>
        {failure ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{failure}</AlertDescription>
            <AlertAction>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setFailure("")
                  setAttempt(attempt + 1)
                }}
              >
                重试
              </Button>
            </AlertAction>
          </Alert>
        ) : savedId && !original ? (
          <div
            role="status"
            aria-label="正在读取模型"
            className="flex flex-col gap-4"
          >
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <ModelForm
            key={revision}
            onUndo={() => setRevision(revision + 1)}
            presetId={presetId}
            row={row}
            catalog={catalog}
            defaults={defaults}
            original={original}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
