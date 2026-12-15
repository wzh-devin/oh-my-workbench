import { useEffect, useId, useState, type FormEvent } from "react"
import {
  AlertCircleIcon,
  BookOpenIcon,
  EyeIcon,
  EyeOffIcon,
  FingerprintIcon,
  KeyRoundIcon,
  LockIcon,
  LockOpenIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import {
  supportsPlatformPasskey,
  type PasskeyLoginApi,
} from "../model/passkeys"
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
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"
import { cn } from "@/lib/utils"
import { noteApi, type NoteApi } from "../api/api"
import type {
  Draft,
  Note,
  NoteContent,
  Notebook,
  Revision,
} from "../model/model"
import { MarkdownPreview } from "./editor/markdown-preview"

const UNLOCK_METHOD = {
  PASSKEY: "passkey",
  PASSWORD: "password",
} as const
type UnlockMethod = (typeof UNLOCK_METHOD)[keyof typeof UNLOCK_METHOD]

const DIALOG_EASE = [0.22, 1, 0.36, 1] as const
const ALERT_REVEAL = { duration: 0.15, ease: DIALOG_EASE }
const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 只验证访问；凭据管理在账号安全设置，密码不会离开弹窗内存。 */
export function UnlockDialog({
  api,
  onPasskey,
  onCancel,
  onClose,
  onUnlock,
  protect = false,
  title,
}: {
  protect?: boolean
  title?: string
  onClose: () => void
  onCancel: () => void
  onUnlock: (password: string) => Promise<void>
  onPasskey: () => Promise<void>
  api: PasskeyLoginApi
}) {
  const id = useId()
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState<UnlockMethod | null>(null)
  const [passkey, setPasskey] = useState<
    "loading" | "enabled" | "password" | "error"
  >("loading")
  const [method, setMethod] = useState<UnlockMethod>(UNLOCK_METHOD.PASSKEY)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const available = await supportsPlatformPasskey()
      const state = available
        ? await api.passkeyStatus(controller.signal)
        : null
      if (!controller.signal.aborted) {
        const next = state?.enabled ? "enabled" : "password"
        setPasskey(next)
        setMethod(
          next === "enabled" ? UNLOCK_METHOD.PASSKEY : UNLOCK_METHOD.PASSWORD
        )
      }
    })().catch(() => {
      if (!controller.signal.aborted) {
        setPasskey("error")
        setMethod(UNLOCK_METHOD.PASSWORD)
      }
    })
    return () => controller.abort()
  }, [api, retry])

  const verify = async (target: UnlockMethod) => {
    if (busy) return
    setBusy(target)
    setError("")
    try {
      if (target === UNLOCK_METHOD.PASSKEY) await onPasskey()
      else await onUnlock(password)
      setPassword("")
      onClose()
    } catch (failure) {
      setError(
        failure instanceof DOMException && failure.name === "NotAllowedError"
          ? "验证已取消，可重试或切换密码"
          : failure instanceof Error
            ? failure.message
            : "验证失败，请重试"
      )
    } finally {
      setBusy(null)
    }
  }

  const resolvedTitle = title ?? (protect ? "为笔记加锁" : "解锁受保护内容")
  const HeaderIcon = protect ? LockIcon : ShieldCheckIcon
  const activeMethod = passkey === "enabled" ? method : UNLOCK_METHOD.PASSWORD

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={!busy}
        className="sm:max-w-sm"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 pr-6">
            <HeaderIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <DialogTitle>{resolvedTitle}</DialogTitle>
          </div>
        </DialogHeader>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            void verify(activeMethod)
          }}
          className="flex flex-col gap-4"
          aria-busy={!!busy}
        >
          {passkey === "loading" ? (
            <Skeleton className="h-9 w-full rounded-lg" />
          ) : passkey === "enabled" ? (
            <div
              role="radiogroup"
              aria-label="验证方式"
              className="grid grid-cols-2 gap-1 rounded-lg bg-muted/75 p-1"
            >
              {(
                [
                  {
                    value: UNLOCK_METHOD.PASSKEY,
                    label: "通行密钥",
                    icon: FingerprintIcon,
                  },
                  {
                    value: UNLOCK_METHOD.PASSWORD,
                    label: "登录密码",
                    icon: KeyRoundIcon,
                  },
                ] as const
              ).map(({ value, label, icon: Icon }) => {
                const active = activeMethod === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!!busy}
                    onClick={() => {
                      setMethod(value)
                      setError("")
                    }}
                    className={cn(
                      "relative flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="unlock-method-pill"
                        transition={PILL_SPRING}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-2xs ring-1 ring-border/60"
                      />
                    )}
                    <Icon
                      className="relative z-10 size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="relative z-10">{label}</span>
                  </button>
                )
              })}
            </div>
          ) : passkey === "error" ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground"
            >
              <span>通行密钥暂不可用</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={!!busy}
                onClick={() => {
                  setPasskey("loading")
                  setRetry((value) => value + 1)
                }}
              >
                <RefreshCwIcon className="size-3" aria-hidden="true" />
                重试
              </Button>
            </div>
          ) : null}

          <div className="relative">
            <AnimatePresence mode="popLayout" initial={false}>
              {activeMethod === UNLOCK_METHOD.PASSKEY ? (
                <motion.button
                  key="passkey-panel"
                  type="button"
                  disabled={!!busy}
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -6 }}
                  transition={ALERT_REVEAL}
                  onClick={() => void verify(UNLOCK_METHOD.PASSKEY)}
                  className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/25 py-6 text-foreground transition-[color,background-color,border-color,scale] outline-none hover:border-foreground/30 hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60 motion-reduce:transition-none"
                >
                  {busy === UNLOCK_METHOD.PASSKEY ? (
                    <Spinner className="size-6" />
                  ) : (
                    <FingerprintIcon
                      className="size-7 text-foreground/85"
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-sm font-medium">
                    {busy === UNLOCK_METHOD.PASSKEY
                      ? "正在验证…"
                      : "点击验证通行密钥"}
                  </span>
                </motion.button>
              ) : (
                <motion.div
                  key="password-panel"
                  initial={{ opacity: 0, x: 6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 6 }}
                  transition={ALERT_REVEAL}
                >
                  <Field>
                    <InputGroup>
                      <InputGroupAddon align="inline-start">
                        <KeyRoundIcon className="size-3.5" aria-hidden="true" />
                      </InputGroupAddon>
                      <InputGroupInput
                        id={id}
                        type={showPassword ? "text" : "password"}
                        disabled={!!busy}
                        autoComplete="current-password"
                        autoFocus
                        value={password}
                        placeholder="输入登录密码"
                        maxLength={24}
                        aria-label="登录密码"
                        aria-invalid={!!error}
                        aria-describedby={error ? `${id}-error` : undefined}
                        onChange={(event) => {
                          setPassword(event.target.value)
                          if (error) setError("")
                        }}
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          size="icon-xs"
                          aria-label={showPassword ? "隐藏密码" : "显示密码"}
                          onClick={() => setShowPassword((prev) => !prev)}
                        >
                          {showPassword ? (
                            <EyeOffIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <EyeIcon className="size-3.5" aria-hidden="true" />
                          )}
                        </InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                  </Field>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <AnimatePresence initial={false}>
            {error && (
              <motion.div
                key="unlock-error"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={ALERT_REVEAL}
              >
                <Alert variant="destructive" id={`${id}-error`}>
                  <AlertCircleIcon aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              </motion.div>
            )}
          </AnimatePresence>

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!!busy}
              onClick={onCancel}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={
                !!busy || (activeMethod === UNLOCK_METHOD.PASSWORD && !password)
              }
            >
              {busy ? (
                <Spinner className="size-3.5" />
              ) : activeMethod === UNLOCK_METHOD.PASSKEY ? (
                <FingerprintIcon className="size-3.5" aria-hidden="true" />
              ) : protect ? (
                <LockIcon className="size-3.5" aria-hidden="true" />
              ) : (
                <LockOpenIcon className="size-3.5" aria-hidden="true" />
              )}
              {busy ? "验证中…" : protect ? "加锁" : "解锁"}
            </Button>
          </DialogFooter>
        </form>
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
