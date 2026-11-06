import { useId, useState, type FormEvent } from "react"
import { toast } from "sonner"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  modelSchema,
  type Model,
  type ModelProvider,
} from "../../model-settings"

/** 模型 ID 与显示名分开配置；保存失败保留输入，成功后才关闭。 */
export function ModelDialog({
  provider,
  pending,
  ready,
  onClose,
  onSave,
}: {
  provider: ModelProvider
  pending: boolean
  ready: boolean
  onClose: () => void
  onSave: (model: Model) => Promise<boolean>
}) {
  const id = useId()
  const [modelId, setModelId] = useState("")
  const [name, setName] = useState("")
  /** 提交前拦截重复 ID，失败时保留用户填写的模型信息。 */
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending || !ready) return
    const result = modelSchema.safeParse({
      id: modelId,
      name: name.trim() || modelId.trim(),
    })
    if (!result.success) {
      toast.error(result.error.issues[0]?.message ?? "请检查模型配置")
      return
    }
    if (provider.models.some((model) => model.id === result.data.id)) {
      toast.error("该模型 ID 已添加")
      return
    }
    if (await onSave(result.data)) onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent
        className="model-settings-overlay max-h-[calc(100dvh-2rem)] overflow-y-auto"
        aria-describedby={undefined}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>添加模型</DialogTitle>
        </DialogHeader>
        {!pending && (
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
        <p className="text-sm text-muted-foreground">{provider.name}</p>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          <Field>
            <FieldLabel htmlFor={`${id}-id`}>模型 ID</FieldLabel>
            <Input
              id={`${id}-id`}
              value={modelId}
              placeholder="例如：deepseek-flash"
              maxLength={200}
              disabled={pending}
              required
              aria-describedby={`${id}-hint`}
              onChange={(event) => setModelId(event.target.value)}
            />
            <p id={`${id}-hint`} className="text-xs text-muted-foreground">
              与服务商提供的模型 ID 保持一致。
            </p>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>显示名称（选填）</FieldLabel>
            <Input
              id={`${id}-name`}
              value={name}
              placeholder="例如：DeepSeek Flash"
              maxLength={100}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type="submit" disabled={pending || !ready}>
              {pending ? "添加中" : "添加"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
