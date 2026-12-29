import { useEffect, useId, useState, type FormEvent } from "react"
import { AlertCircleIcon, BookOpenIcon, LockIcon } from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"
import { noteApi, type NoteApi } from "../api/api"
import type {
  Draft,
  Note,
  NoteContent,
  Notebook,
  Revision,
} from "../model/model"
import { MarkdownPreview } from "./editor/markdown-preview"

/** Open the workbench verification window only after an explicit user gesture. */
export function UnlockDialog({
  title = "解锁受保护内容",
  onUnlock,
  onCancel,
  onClose,
}: {
  title?: string
  onUnlock: () => Promise<void>
  onCancel: () => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  /** Keep the draft in this window while the platform verifies the current account. */
  async function verify() {
    setBusy(true)
    setError("")
    try {
      await onUnlock()
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "验证失败，请重试")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          请在工作台窗口验证身份。验证通过后，此编辑器可访问加锁内容 5 分钟。
        </p>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button onClick={() => void verify()} disabled={busy}>
            {busy && <Spinner />}
            {busy ? "等待工作台验证" : error ? "重试" : "前往工作台验证"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 创建即落库；取消不产生记录，失败保留标题以便重试。 */
export function CreateLockedNoteDialog({
  draft,
  onClose,
  onCreate,
}: {
  draft: Draft
  onClose: () => void
  onCreate: (title: string) => Promise<void>
}) {
  const id = useId()
  const [title, setTitle] = useState(draft.title)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={!busy}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 pr-6">
            <LockIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <DialogTitle>新建加锁笔记</DialogTitle>
          </div>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault()
            if (busy) return
            setBusy(true)
            setError("")
            try {
              await onCreate(title)
            } catch (err) {
              setError(err instanceof Error ? err.message : "创建失败，请重试")
            } finally {
              setBusy(false)
            }
          }}
        >
          <Field>
            <FieldLabel htmlFor={id}>笔记标题</FieldLabel>
            <InputGroup>
              <InputGroupAddon align="inline-start">
                <LockIcon className="size-3.5" aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                id={id}
                autoFocus
                maxLength={200}
                value={title}
                disabled={busy}
                placeholder="输入笔记标题"
                onChange={(event) => {
                  setTitle(event.target.value)
                  if (error) setError("")
                }}
              />
            </InputGroup>
          </Field>
          {error && (
            <Alert variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy && <Spinner className="size-3.5" />}
              {busy ? "创建中…" : "创建加锁笔记"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** 笔记本沿用简单名称和版本号，保存失败保留输入。 */
export function NotebookDialog({
  source,
  onClose,
  onSaved,
}: {
  source: Notebook | null
  onClose: () => void
  onSaved: () => void
}) {
  const id = useId()
  const [name, setName] = useState(source?.name ?? "")
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    try {
      await noteApi.saveNotebook(name, source ?? undefined)
      onSaved()
      onClose()
      toast.success("已保存")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败")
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
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2 pr-6">
            <BookOpenIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <DialogTitle>{source ? "重命名笔记本" : "新建笔记本"}</DialogTitle>
          </div>
        </DialogHeader>
        <form
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <Field>
            <FieldLabel htmlFor={id}>笔记本名称</FieldLabel>
            <InputGroup>
              <InputGroupAddon align="inline-start">
                <BookOpenIcon className="size-3.5" aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                id={id}
                autoFocus
                value={name}
                placeholder="输入笔记本名称"
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            </InputGroup>
          </Field>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={busy || !name.trim()}>
              {busy && <Spinner className="size-3.5" />}
              {busy ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** 版本列表按需加载，选中后才解密快照；恢复前由调用方保护当前草稿。 */
export function RevisionsDialog({
  api,
  note,
  onClose,
  onRestore,
  onLocked,
}: {
  api: NoteApi
  note: Note
  onClose: () => void
  onRestore: (revision: string) => Promise<void>
  onLocked: () => void
}) {
  const [records, setRecords] = useState<Revision[]>([])
  const [selected, setSelected] = useState<Revision | null>(null)
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [previewStatus, setPreviewStatus] = useState<
    "idle" | "loading" | "error"
  >("idle")
  const [revision, setRevision] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void api.revisions(note.id, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) {
          setRecords(result)
          setStatus("ready")
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setStatus("error")
          toast.error(error instanceof Error ? error.message : "读取历史失败")
          if (
            error instanceof Error &&
            "status" in error &&
            error.status === 423
          )
            onLocked()
        }
      }
    )
    return () => controller.abort()
  }, [note.id, revision, onLocked, api])
  useEffect(() => {
    if (!selectedId) return
    const controller = new AbortController()
    void api.revision(note.id, selectedId, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) {
          setSelected(result)
          setPreviewStatus("idle")
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setPreviewStatus("error")
          toast.error(error instanceof Error ? error.message : "读取版本失败")
          if (
            error instanceof Error &&
            "status" in error &&
            error.status === 423
          )
            onLocked()
        }
      }
    )
    return () => controller.abort()
  }, [note.id, selectedId, previewRevision, onLocked, api])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-4xl"
      >
        <DialogHeader>
          <DialogTitle>历史版本</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto sm:flex-row">
          <div className="flex max-h-56 shrink-0 flex-col gap-1 overflow-auto sm:max-h-96 sm:w-52">
            {status === "loading" ? (
              <Skeleton className="h-24 w-full" />
            ) : status === "error" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStatus("loading")
                  setRevision((value) => value + 1)
                }}
              >
                重试
              </Button>
            ) : records.length === 0 ? (
              <p role="status">暂无历史版本</p>
            ) : (
              records.map((record) => (
                <Button
                  type="button"
                  key={record.id}
                  variant={selectedId === record.id ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => {
                    if (selectedId === record.id) return
                    setSelected(null)
                    setPreviewStatus("loading")
                    setSelectedId(record.id)
                  }}
                >
                  {formatDateTime(record.createdAt)}
                </Button>
              ))
            )}
          </div>
          <div className="flex min-h-64 min-w-0 flex-1 flex-col">
            {previewStatus === "loading" ? (
              <Skeleton className="min-h-64 flex-1" />
            ) : previewStatus === "error" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPreviewStatus("loading")
                  setPreviewRevision((value) => value + 1)
                }}
              >
                重试
              </Button>
            ) : selected ? (
              <MarkdownPreview
                markdown={selected.markdown ?? ""}
                title="历史版本预览"
              />
            ) : (
              <p className="text-sm text-muted-foreground">选择版本</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onClose}
          >
            关闭
          </Button>
          <Button
            type="button"
            disabled={!selected || busy}
            onClick={async () => {
              if (!selected || busy) return
              setBusy(true)
              try {
                await onRestore(selected.id)
                onClose()
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "恢复失败")
              } finally {
                setBusy(false)
              }
            }}
          >
            恢复此版本
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 并列比较冲突内容；用户选择服务器版本或另存副本，禁止静默覆盖。 */
const comparisonText = (note: NoteContent | Note, notebooks: Notebook[]) =>
  [
    `标题：${note.title}`,
    `笔记本：${notebooks.find((book) => book.id === note.notebookId)?.name ?? (note.notebookId ? "笔记本已删除" : "未分类")}`,
    `标签：${note.tags.join("、") || "—"}`,
    `收藏：${note.favorite ? "是" : "否"}；加锁：${note.requiresUnlock ? "是" : "否"}`,
    `日记日期：${note.diaryDate ?? "—"}`,
    "",
    note.markdown ?? "",
  ].join("\n")

/** 只在用户明确选择后替换草稿；正文和元数据一起展示，避免误判冲突。 */
export function ConflictDialog({
  draft,
  remote,
  notebooks,
  onClose,
  onRemote,
  onCopy,
}: {
  draft: Draft
  remote: Note
  notebooks: Notebook[]
  onClose: () => void
  onRemote: () => void
  onCopy: () => Promise<boolean>
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-4xl"
      >
        <DialogHeader>
          <DialogTitle>比较修改</DialogTitle>
        </DialogHeader>
        <div className="grid min-h-0 grid-cols-1 gap-4 overflow-auto sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="notes-local-conflict">当前草稿</FieldLabel>
            <Textarea
              id="notes-local-conflict"
              readOnly
              value={comparisonText(draft, notebooks)}
              placeholder="当前草稿"
              rows={12}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="notes-remote-conflict">服务器版本</FieldLabel>
            <Textarea
              id="notes-remote-conflict"
              readOnly
              value={comparisonText(remote, notebooks)}
              placeholder="服务器版本"
              rows={12}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              onRemote()
              onClose()
            }}
          >
            使用服务器版本
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                if (await onCopy()) onClose()
              } finally {
                setBusy(false)
              }
            }}
          >
            另存为副本
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
