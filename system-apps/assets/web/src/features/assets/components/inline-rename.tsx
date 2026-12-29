import { useId, useRef, type Dispatch, type SetStateAction } from "react"
import { toast } from "sonner"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { assetName, type AssetEntry } from "../model/asset-rules"
import { fileNameParts } from "../model/file-name"
import { CheckIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createFolder, renameEntry } from "../model/store"

export type RenameDraft = {
  id: string
  value: string
  pending: boolean
  error: string
}

/** 主文件名原位编辑，后缀只读；失败保留草稿供直接重试。 */
export function InlineRename({
  entry,
  draft,
  onChange,
  onClose,
}: {
  entry: AssetEntry
  draft: RenameDraft
  onChange: (next: Partial<Omit<RenameDraft, "id">>) => void
  onClose: () => void
}) {
  const { extension } =
    entry.kind === "file" ? fileNameParts(entry.name) : { extension: "" }
  const errorId = useId()
  const running = useRef(false),
    cancelled = useRef(false)
  const save = async () => {
    if (running.current || cancelled.current || draft.pending) return
    running.current = true
    onChange({ error: "" })
    try {
      if (!draft.value.trim()) throw new Error("请输入名称")
      const name = assetName(draft.value.trim() + extension)
      if (entry.kind === "file" && fileNameParts(name).extension !== extension)
        throw new Error("不能修改文件后缀名")
      if (name !== entry.name) {
        onChange({ pending: true })
        await renameEntry(entry.id, name)
        toast.success("名称已更新")
      }
      onClose()
    } catch (caught) {
      onChange({
        error: caught instanceof Error ? caught.message : "重命名失败，请重试",
      })
    } finally {
      running.current = false
      onChange({ pending: false })
    }
  }
  return (
    <div className="flex max-w-sm min-w-0 flex-1 flex-col gap-1">
      <InputGroup>
        <InputGroupInput
          aria-label={`重命名：${entry.name}`}
          aria-invalid={!!draft.error}
          aria-describedby={draft.error ? errorId : undefined}
          placeholder="请输入名称"
          value={draft.value}
          maxLength={200 - extension.length}
          disabled={draft.pending}
          // 保留输入框原生的复制、粘贴和长按选词。
          onContextMenu={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            onChange({ value: event.target.value, error: "" })
          }}
          onBlur={() => {
            void save()
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Enter") {
              event.preventDefault()
              event.stopPropagation()
              void save()
            }
            if (event.key === "Escape" && !draft.pending) {
              event.preventDefault()
              event.stopPropagation()
              cancelled.current = true
              onClose()
            }
          }}
        />
        {extension && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>{extension}</InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
      {draft.error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {draft.error}
        </p>
      )}
    </div>
  )
}

export type FolderDraft = {
  name: string
  pending: boolean
  error: string
}

/** 在首行或首张卡片中命名，显式提交，失焦不写入。 */
export function InlineNewFolder({
  connectionId,
  parentId,
  grid,
  draft,
  setDraft,
}: {
  connectionId: string
  parentId: string | null
  grid: boolean
  draft: FolderDraft
  setDraft: Dispatch<SetStateAction<FolderDraft | null>>
}) {
  const { name, pending, error } = draft
  const errorId = useId()
  return (
    <form
      className="flex min-w-0 flex-1 items-start gap-2 sm:max-w-xs"
      onContextMenu={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onSubmit={async (event) => {
        event.preventDefault()
        if (pending) return
        const saving = { ...draft, pending: true }
        setDraft(saving)
        try {
          await createFolder(connectionId, parentId, assetName(name))
          // 等待期间用户可能已切换目录，旧请求不能覆盖新的草稿。
          setDraft((current) => (current === saving ? null : current))
          toast.success("文件夹已创建")
        } catch (caught) {
          const error =
            caught instanceof Error ? caught.message : "新建文件夹失败"
          setDraft((current) =>
            current === saving ? { ...draft, error } : current
          )
        }
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <InputGroup>
          <InputGroupInput
            autoFocus
            value={name}
            maxLength={200}
            disabled={pending}
            aria-label="文件夹名称"
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            onFocus={(event) => {
              event.currentTarget.select()
              event.currentTarget
                .closest('[data-slot="grid-content"]')
                ?.scrollTo({ top: 0 })
            }}
            onChange={(event) => {
              setDraft({ ...draft, name: event.target.value, error: "" })
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === "Escape") {
                event.preventDefault()
                event.stopPropagation()
                setDraft(null)
              }
            }}
          />
        </InputGroup>
        {error && (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <div
        className={
          grid
            ? "absolute top-2 right-2 flex gap-1"
            : "flex h-8 items-center gap-1"
        }
      >
        <Button
          type="submit"
          size="icon-sm"
          variant="outline"
          aria-label="确认新建"
          title="确认新建"
          disabled={pending}
        >
          <CheckIcon aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="取消新建"
          title="取消新建"
          disabled={pending}
          onClick={() => setDraft(null)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
    </form>
  )
}
