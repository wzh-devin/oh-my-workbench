import { useCallback, type RefObject } from "react"
import { toast } from "sonner"
import {
  noteApi,
  NoteApiError,
  type AttachmentStorage,
  type AttachmentUpload,
} from "../../api/api"
import { RichMarkdownEditor } from "./rich-markdown-editor"

/** 所见即所得（WYSIWYG）富文本 Markdown 编辑器，内置粘贴/拖入文件默认转存上传。 */
export function MarkdownEditor({
  value,
  readOnly,
  storage,
  onOpenStorage,
  onChange,
  onComposition,
}: {
  value: string
  readOnly: boolean
  storage: AttachmentStorage | null
  onOpenStorage: () => void
  onChange: (markdown: string) => void
  onComposition: (active: boolean) => void
  textareaRef?: RefObject<HTMLTextAreaElement | null>
}) {
  const handleUploadFiles = useCallback(
    async (files: File[]): Promise<AttachmentUpload[]> => {
      if (!files.length) return []
      if (!storage?.configured) {
        toast.error("请配置文件转存的存储信息", {
          id: "note-attachment-storage-missing",
          action: {
            label: "去配置",
            onClick: onOpenStorage,
          },
        })
        return []
      }

      const toastId = toast.loading(
        files.length === 1
          ? `正在上传 ${files[0].name}…`
          : `正在上传 ${files.length} 个文件…`
      )
      const uploaded: AttachmentUpload[] = []
      try {
        for (const file of files) {
          const item = await noteApi.uploadAttachment(file)
          uploaded.push(item)
        }
        toast.success(
          uploaded.length === 1
            ? `已转存 ${uploaded[0].name}`
            : `已转存 ${uploaded.length} 个文件`,
          { id: toastId }
        )
        return uploaded
      } catch (error) {
        if (error instanceof NoteApiError && error.status === 412) {
          toast.error("请配置文件转存的存储信息", {
            id: toastId,
            action: {
              label: "去配置",
              onClick: onOpenStorage,
            },
          })
          return uploaded
        }
        toast.error(
          error instanceof Error ? error.message : "文件转存失败，请重试",
          { id: toastId }
        )
        return uploaded
      }
    },
    [storage, onOpenStorage]
  )

  return (
    <div
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label="文档编辑器"
    >
      <RichMarkdownEditor
        value={value}
        readOnly={readOnly}
        onChange={onChange}
        onComposition={onComposition}
        onUploadFiles={handleUploadFiles}
      />
    </div>
  )
}
