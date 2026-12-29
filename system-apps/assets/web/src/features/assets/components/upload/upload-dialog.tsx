import { useEffect, useRef, useState } from "react"
import { cn } from "cn"
import {
  CloudUploadIcon,
  FolderPlusIcon,
  PlusIcon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import { Button } from "@/components/ui/button"
import { FileType } from "@/components/reui/file-type"
import { Spinner } from "@/components/ui/spinner"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { useFileUpload } from "@/hooks/use-file-upload"
import { Choice } from "@/features/workbench/components/components"
import { formatSize } from "@/features/workbench/model/model"
import { useWorkbench } from "@/features/workbench/model/store"
import { droppedFiles } from "../../model/file-drop"
import { trashedEntryIds } from "../../model/asset-rules"
import {
  enqueueAssetFiles,
  MAX_UPLOAD_FILE_SIZE,
  MAX_UPLOAD_FILES,
} from "../../model/upload-enqueue"
import { FolderPicker } from "../folder-picker"

/** 文件选择与持久化队列分开，关闭弹窗保留传输和恢复入口。 */
export function UploadDialog({
  connectionId,
  parentId = null,
  initialFiles,
  onClose,
  onQueued,
}: {
  connectionId: string
  parentId?: string | null
  initialFiles?: File[]
  onClose: () => void
  onQueued?: () => void
}) {
  const { data } = useWorkbench()
  const connections = data.connections.filter(
    (record) => record.status === "connected"
  )
  const [targetId, setTargetId] = useState(
    connections.find((record) => record.id === connectionId)?.id ??
      connections[0]?.id ??
      ""
  )
  const [destinationId, setDestinationId] = useState(parentId ?? "root"),
    [busy, setBusy] = useState(false)
  const directoryInput = useRef<HTMLInputElement>(null)
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState("")
  const previousCount = useRef(0)
  const initialized = useRef(false)
  const [upload, actions] = useFileUpload({
    multiple: true,
    maxFiles: MAX_UPLOAD_FILES,
    maxSize: MAX_UPLOAD_FILE_SIZE,
    onError: () => setNotice(`每批最多 ${MAX_UPLOAD_FILES} 个，单个 10 GiB`),
    onDuplicates: (count) => setNotice(`已跳过 ${count} 个重复文件`),
  })
  // 提示留在标题旁，避免窄屏下的通知挡住上传按钮。
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(""), 3000)
    return () => window.clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    if (initialFiles?.length) actions.addFiles(initialFiles)
  }, [initialFiles, actions])
  const trashIds = trashedEntryIds(data),
    folders = data.assetFolders.filter(
      (entry) => entry.connectionId === targetId && !trashIds.has(entry.id)
    )
  /** 读取文件夹期间锁定本批操作，防止遗漏尚未读完的文件。 */
  async function readDrop(transfer: DataTransfer) {
    setReading(true)
    try {
      const files = await droppedFiles(transfer)
      if (files.length) actions.addFiles(files)
      else setNotice("没有可添加的文件")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "读取文件失败")
    } finally {
      setReading(false)
    }
  }
  /** 仅在持久化成功后关闭选择器，传输进度由任务面板接管。 */
  const submit = async () => {
    if (busy || !upload.files.length) return
    setBusy(true)
    try {
      const selected = upload.files.flatMap((record) =>
        record.file instanceof File ? [record.file] : []
      )
      await enqueueAssetFiles(
        data,
        targetId,
        destinationId === "root" ? null : destinationId,
        selected
      )
      actions.clearFiles()
      onClose()
      onQueued?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加入上传队列失败")
    } finally {
      setBusy(false)
    }
  }
  const count = upload.files.length
  const selectedSize = upload.files.reduce(
    (sum, record) => sum + record.file.size,
    0
  )
  const locked = busy || reading
  const fileButton = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  // 追加文件时只滚动清单，保持选择入口和提交按钮在原位。
  useEffect(() => {
    if (
      previousCount.current &&
      count > previousCount.current &&
      list.current
    ) {
      list.current.scrollTop = list.current.scrollHeight
    }
    if (count < previousCount.current) setNotice("")
    if (!count && previousCount.current) fileButton.current?.focus()
    previousCount.current = count
  }, [count])

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        initialFocus={fileButton}
        showCloseButton={!busy}
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-xl"
        onDragEnter={(event) => {
          if (!locked && event.dataTransfer.types.includes("Files"))
            actions.handleDragEnter(event)
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return
          actions.handleDragOver(event)
          event.dataTransfer.dropEffect = locked ? "none" : "copy"
        }}
        onDragLeave={actions.handleDragLeave}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          actions.handleDragLeave(event)
          if (!locked && event.dataTransfer.types.includes("Files"))
            void readDrop(event.dataTransfer)
        }}
        onPaste={(event) => {
          if (locked || !event.clipboardData.files.length) return
          event.preventDefault()
          event.stopPropagation()
          actions.addFiles(event.clipboardData.files)
        }}
      >
        <DialogHeader className="flex-row items-center pr-7">
          <DialogTitle className="shrink-0">上传文件</DialogTitle>
          <span role="status" className="text-xs text-muted-foreground">
            {notice}
          </span>
        </DialogHeader>
        <div className="-mx-1 -my-1 flex min-h-0 flex-col gap-4 overflow-y-auto p-1">
          <div className="grid shrink-0 grid-cols-2 gap-3">
            <Field className="min-w-0">
              <FieldLabel>目标存储</FieldLabel>
              <Choice
                value={targetId}
                onChange={(id) => {
                  setTargetId(id)
                  setDestinationId("root")
                }}
                options={connections.map((record) => ({
                  value: record.id,
                  label: record.name,
                }))}
                label="目标存储"
                disabled={locked}
              />
            </Field>
            <Field className="min-w-0">
              <FieldLabel>目标目录</FieldLabel>
              <FolderPicker
                value={destinationId}
                onChange={setDestinationId}
                disabled={locked}
                folders={folders}
              />
            </Field>
          </div>

          <div
            className={cn(
              "group/picker relative flex shrink-0 items-center gap-2",
              count
                ? "flex-wrap justify-between"
                : "flex-col justify-center gap-4 rounded-xl border border-dashed border-muted-foreground/40 bg-muted/20 py-7 text-center transition-colors hover:border-muted-foreground/70 hover:bg-muted/50"
            )}
          >
            {count ? (
              <div
                role="status"
                className="flex items-center gap-2 text-sm tabular-nums"
              >
                <span className="font-medium">{count} 个文件</span>
                <span className="text-xs text-muted-foreground">
                  {formatSize(selectedSize)}
                </span>
              </div>
            ) : (
              <>
                <div
                  aria-hidden="true"
                  className="pointer-events-none relative mt-1 flex items-center justify-center"
                >
                  <FileType
                    type="pdf"
                    variant="light"
                    className="-rotate-12 transition-transform motion-safe:group-hover/picker:-translate-x-1 motion-safe:group-hover/picker:-rotate-20 motion-reduce:transition-none"
                  />
                  <FileType
                    type="image"
                    size="lg"
                    variant="light"
                    className="z-10 -mx-3 -translate-y-1 transition-transform motion-safe:group-hover/picker:-translate-y-2 motion-reduce:transition-none"
                  />
                  <FileType
                    type="xlsx"
                    variant="light"
                    className="rotate-12 transition-transform motion-safe:group-hover/picker:translate-x-1 motion-safe:group-hover/picker:rotate-20 motion-reduce:transition-none"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">拖入文件或文件夹</span>
                  <span className="text-xs text-muted-foreground">
                    支持粘贴 · 最多 {MAX_UPLOAD_FILES} 个 · 单个 10 GiB
                  </span>
                </div>
              </>
            )}
            <div
              className={cn(
                "flex items-center",
                count ? "ml-auto gap-1" : "gap-2"
              )}
            >
              <Button
                type="button"
                size="sm"
                ref={fileButton}
                variant={count ? "ghost" : "default"}
                disabled={locked}
                className={
                  !count
                    ? "cursor-pointer after:absolute after:inset-0 active:not-aria-[haspopup]:translate-none"
                    : undefined
                }
                onClick={actions.openFileDialog}
              >
                <PlusIcon aria-hidden="true" />
                {count ? (
                  <span>
                    <span className="max-sm:sr-only">添加</span>文件
                  </span>
                ) : (
                  "选择文件"
                )}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={count ? "ghost" : "outline"}
                className="relative cursor-pointer"
                disabled={locked}
                onClick={() => directoryInput.current?.click()}
              >
                <FolderPlusIcon aria-hidden="true" />
                {count ? (
                  <span>
                    <span className="max-sm:sr-only">添加</span>文件夹
                  </span>
                ) : (
                  "选择文件夹"
                )}
              </Button>
            </div>
          </div>
          <input
            {...actions.getInputProps({ disabled: locked })}
            aria-label="选择上传文件"
            hidden
          />
          <input
            type="file"
            multiple
            disabled={locked}
            aria-label="选择上传文件夹"
            hidden
            ref={(node) => {
              directoryInput.current = node
              node?.setAttribute("webkitdirectory", "")
            }}
            onChange={(event) => {
              if (event.target.files) actions.addFiles(event.target.files)
              event.target.value = ""
            }}
          />
          {count > 0 && (
            <ul
              ref={list}
              className="-mt-2 min-h-14 divide-y overflow-y-auto overscroll-contain border-t"
              aria-label="待上传文件"
            >
              {upload.files.map(({ file, preview, id }) => {
                const path = file instanceof File ? file.webkitRelativePath : ""
                const folder = path.slice(0, path.lastIndexOf("/"))
                return (
                  <li
                    key={id}
                    className="flex min-w-0 items-center gap-3 py-2.5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
                  >
                    {preview ? (
                      <img
                        src={preview}
                        alt=""
                        loading="lazy"
                        className="size-8 shrink-0 rounded-md object-cover"
                      />
                    ) : (
                      <FileTypeIcon file={file} size="sm" />
                    )}
                    <div
                      className="flex min-w-0 flex-1 flex-col"
                      title={path || file.name}
                    >
                      <span className="truncate text-sm">{file.name}</span>
                      {folder && (
                        <span className="truncate text-xs text-muted-foreground">
                          {folder}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatSize(file.size)}
                    </span>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="text-muted-foreground"
                      aria-label={`移除：${path || file.name}`}
                      disabled={locked}
                      onClick={(event) => {
                        const row = event.currentTarget.closest("li")
                        const neighbor =
                          row?.nextElementSibling ?? row?.previousElementSibling
                        neighbor
                          ?.querySelector("button")
                          ?.focus({ preventScroll: true })
                        actions.removeFile(id)
                      }}
                    >
                      <XIcon aria-hidden="true" />
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        {count > 0 && (
          <DialogFooter className="flex-row items-center justify-end">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="mr-auto text-muted-foreground"
              disabled={locked}
              onClick={actions.clearFiles}
            >
              清空
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={locked || !targetId}
              onClick={() => void submit()}
            >
              {busy ? (
                <Spinner aria-hidden="true" />
              ) : (
                <UploadIcon aria-hidden="true" />
              )}
              {busy ? "加入队列中…" : "开始上传"}
            </Button>
          </DialogFooter>
        )}
        {(upload.isDragging || reading) && (
          <div
            role="status"
            className="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-foreground/50 bg-popover text-sm font-medium motion-safe:animate-in motion-safe:fade-in motion-safe:duration-100 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            <CloudUploadIcon
              aria-hidden="true"
              className="size-9"
              strokeWidth={1.5}
            />
            {reading ? "正在读取文件…" : "松开以添加文件"}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
