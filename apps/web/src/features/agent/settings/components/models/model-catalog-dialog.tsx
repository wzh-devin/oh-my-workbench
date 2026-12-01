import { useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Field, FieldLabel } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import {
  modelApi,
  type CatalogModel,
  type WorkspaceProviderInput,
} from "../../api/model-api"

export function ModelCatalogDialog({
  open,
  onOpenChange,
  provider,
  added,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  provider: WorkspaceProviderInput
  added: string[]
  onConfirm: (catalog: CatalogModel[], selectedIds: string[]) => boolean
}) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(() => [...new Set(added)])
  const [attempt, setAttempt] = useState(0)
  const [snapshot, setSnapshot] = useState<{
    owner: string
    models: CatalogModel[]
    error: string
  }>()
  const owner = JSON.stringify(provider)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void modelApi
      .workspaceCatalog(
        JSON.parse(owner) as WorkspaceProviderInput,
        controller.signal
      )
      .then((models) => {
        if (!controller.signal.aborted)
          setSnapshot({ owner, models, error: "" })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const message =
            error instanceof Error ? error.message : "获取模型失败"
          setSnapshot({
            owner,
            models: [],
            error: message,
          })
          toast.error(message)
        }
      })
    return () => controller.abort()
  }, [open, owner, attempt])
  const current = snapshot?.owner === owner ? snapshot : undefined
  const models = (current?.models ?? []).filter((model) =>
    `${model.name} ${model.modelId}`.toLowerCase().includes(query.toLowerCase())
  )
  const addedIds = new Set(added)
  const selectedIds = new Set(selected)
  const allSelected =
    models.length > 0 && models.every((model) => selectedIds.has(model.modelId))
  const partiallySelected =
    !allSelected && models.some((model) => selectedIds.has(model.modelId))
  const changed =
    selectedIds.size !== addedIds.size ||
    selected.some((modelId) => !addedIds.has(modelId))
  const retry = () => {
    setSnapshot(undefined)
    setAttempt((value) => value + 1)
  }
  const limit = selected.length > 50
  const select = (values: string[]) => {
    if (values.length > 50) {
      toast.warning("每个服务商最多配置 50 个模型")
      return
    }
    setSelected([...new Set(values)])
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[calc(100svh-2rem)] grid-rows-[auto_auto_minmax(0,1fr)_auto]"
      >
        <DialogHeader>
          <DialogTitle>选择模型</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Field>
            <FieldLabel htmlFor={`${id}-search`} className="sr-only">
              搜索模型
            </FieldLabel>
            <Input
              id={`${id}-search`}
              placeholder="搜索模型名称或 ID"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </Field>
          {current && !current.error && models.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Checkbox
                checked={allSelected}
                indeterminate={partiallySelected}
                onCheckedChange={(checked) =>
                  select(
                    checked
                      ? [
                          ...new Set([
                            ...selected,
                            ...models.map((model) => model.modelId),
                          ]),
                        ]
                      : selected.filter(
                          (value) =>
                            !models.some((model) => model.modelId === value)
                        )
                  )
                }
              />
              全选
            </label>
          )}
        </div>
        <ScrollArea className="min-h-0">
          {!current ? (
            <div
              role="status"
              aria-label="正在获取模型列表"
              className="flex flex-col gap-3"
            >
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : current.error ? (
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                重试
              </Button>
            </div>
          ) : models.length ? (
            <div className="flex flex-col gap-3">
              {models.map((model) => (
                <label
                  key={model.modelId}
                  className="flex min-w-0 items-center gap-2 text-sm"
                >
                  <Checkbox
                    checked={selectedIds.has(model.modelId)}
                    onCheckedChange={(checked) =>
                      select(
                        checked
                          ? [...selected, model.modelId]
                          : selected.filter((value) => value !== model.modelId)
                      )
                    }
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="break-all">
                      {model.name || model.modelId}
                    </span>
                    {model.name && model.name !== model.modelId && (
                      <span className="text-xs break-all text-muted-foreground">
                        {model.modelId}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p role="status" className="text-sm text-muted-foreground">
                {query ? "没有匹配的模型" : "供应商没有返回模型"}
              </p>
              <Button type="button" size="sm" variant="outline" onClick={retry}>
                重新获取
              </Button>
            </div>
          )}
        </ScrollArea>
        <div className="flex flex-col gap-3">
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!changed || limit || !current || Boolean(current.error)}
              onClick={() => {
                if (onConfirm(current!.models, selected)) onOpenChange(false)
              }}
            >
              确定
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
