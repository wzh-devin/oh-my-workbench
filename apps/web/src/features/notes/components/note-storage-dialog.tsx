import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react"
import { Link } from "react-router"
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CloudUploadIcon,
  CopyIcon,
  DatabaseIcon,
  FileTextIcon,
  FolderOpenIcon,
  FolderSyncIcon,
  FolderTreeIcon,
  HardDriveIcon,
  ImageIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { assetApi } from "@/features/assets/api/api"
import { detectStorageProvider } from "@/features/workbench/components/storage-provider"
import { noteApi, type AttachmentStorage } from "../api/api"
import { cn } from "@/lib/utils"

type StorageConnection = Awaited<
  ReturnType<typeof assetApi.connections>
>[number]

const STORAGE_KIND = {
  S3: "s3",
  LOCAL: "local",
} as const
type SelectedKind = (typeof STORAGE_KIND)[keyof typeof STORAGE_KIND]

const SAMPLE_FILE = {
  IMAGE: "image.png",
  DOCUMENT: "report.pdf",
} as const
type SampleFile = (typeof SAMPLE_FILE)[keyof typeof SAMPLE_FILE]

const PREFIX_PRESETS = [
  { label: "notes/attachments", value: "notes/attachments" },
  { label: "notes/media", value: "notes/media" },
  { label: "attachments", value: "attachments" },
  { label: "根目录", value: "" },
] as const

const STORAGE_OPTIONS = [
  {
    value: STORAGE_KIND.S3,
    label: "对象存储",
    icon: CloudUploadIcon,
  },
  {
    value: STORAGE_KIND.LOCAL,
    label: "本地目录",
    icon: HardDriveIcon,
  },
] as const

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const PANEL_SWAP = { duration: 0.15, ease: REVEAL_EASE }
const MICRO_REVEAL = { duration: 0.2, ease: REVEAL_EASE }
const SELECTION_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 配置记事本粘贴/拖入图片与文件的默认转存位置（本地目录或已有 S3/MinIO 存储连接）。 */
export function NoteStorageDialog({
  open,
  storage,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  storage: AttachmentStorage | null
  onOpenChange: (open: boolean) => void
  onSaved: (next: AttachmentStorage) => void
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
    >
      <DialogContent aria-describedby={undefined} className="sm:max-w-lg">
        {open && (
          <NoteStorageForm
            key={`${storage?.version ?? 0}:${storage?.kind ?? ""}`}
            storage={storage}
            saving={saving}
            setSaving={setSaving}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** 弹窗内部表单：维护当前草稿、连接加载态、实时路径预览与清除确认。 */
function NoteStorageForm({
  storage,
  saving,
  setSaving,
  onClose,
  onSaved,
}: {
  storage: AttachmentStorage | null
  saving: boolean
  setSaving: (value: boolean) => void
  onClose: () => void
  onSaved: (next: AttachmentStorage) => void
}) {
  const id = useId()
  const [kind, setKind] = useState<SelectedKind>(
    storage?.kind === STORAGE_KIND.LOCAL ? STORAGE_KIND.LOCAL : STORAGE_KIND.S3
  )
  const [localDir, setLocalDir] = useState(storage?.localDir ?? "")
  const [connectionId, setConnectionId] = useState(storage?.connectionId ?? "")
  const [pathPrefix, setPathPrefix] = useState(
    storage?.pathPrefix ?? "notes/attachments"
  )
  const [connections, setConnections] = useState<StorageConnection[]>([])
  const [loadingConns, setLoadingConns] = useState(true)
  const [connsError, setConnsError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [sampleFile, setSampleFile] = useState<SampleFile>(SAMPLE_FILE.IMAGE)
  const [copied, setCopied] = useState(false)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)

  const copyTimerRef = useRef<number | null>(null)

  const reloadConnections = () => {
    setLoadingConns(true)
    setConnsError(null)
    setReloadTick((tick) => tick + 1)
  }

  useEffect(() => {
    const controller = new AbortController()
    void assetApi
      .connections(controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return
        setConnections(items)
        setConnectionId((current) => {
          if (current && items.some((c) => c.id === current)) return current
          const firstEnabled = items.find((c) => c.enabled)
          return firstEnabled?.id ?? items[0]?.id ?? ""
        })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setConnections([])
        setConnsError(
          error instanceof Error ? error.message : "加载存储连接失败"
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingConns(false)
      })
    return () => controller.abort()
  }, [reloadTick])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const selectedConn = connections.find((item) => item.id === connectionId)
  const cleanPrefix = pathPrefix.trim().replace(/^\/+|\/+$/g, "")
  const cleanLocalDir = localDir.trim().replace(/\/+$/, "")

  const fullPreviewPath =
    kind === STORAGE_KIND.S3
      ? selectedConn
        ? `s3://${selectedConn.bucket}/${cleanPrefix ? `${cleanPrefix}/` : ""}2026/12/${sampleFile}`
        : null
      : cleanLocalDir
        ? `${cleanLocalDir}/2026/12/${sampleFile}`
        : null

  const isDirty = storage?.configured
    ? kind !== storage.kind ||
      (kind === STORAGE_KIND.S3
        ? connectionId !== storage.connectionId ||
          pathPrefix.trim() !== storage.pathPrefix
        : localDir.trim() !== storage.localDir)
    : kind === STORAGE_KIND.S3
      ? Boolean(connectionId)
      : Boolean(cleanLocalDir)

  const selectKind = (next: SelectedKind) => {
    if (next === kind) return
    setKind(next)
    setFieldError(null)
  }

  const handleKindKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault()
      selectKind(
        kind === STORAGE_KIND.S3 ? STORAGE_KIND.LOCAL : STORAGE_KIND.S3
      )
    }
  }

  const copyPreviewPath = async () => {
    if (!fullPreviewPath) return
    try {
      await navigator.clipboard.writeText(fullPreviewPath)
      setCopied(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error("复制路径失败")
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    if (kind === STORAGE_KIND.LOCAL && !cleanLocalDir) {
      setFieldError("请输入本地绝对目录路径")
      return
    }
    if (kind === STORAGE_KIND.S3 && !connectionId) {
      setFieldError("请先选择或创建一个 S3 存储连接")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const saved = await noteApi.saveAttachmentStorage({
        kind,
        localDir: kind === STORAGE_KIND.LOCAL ? localDir.trim() : "",
        connectionId: kind === STORAGE_KIND.S3 ? connectionId : "",
        pathPrefix: kind === STORAGE_KIND.S3 ? pathPrefix.trim() : "",
        version: storage?.version ?? 0,
      })
      onSaved(saved)
      toast.success("文件转存存储已保存")
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存存储配置失败")
    } finally {
      setSaving(false)
    }
  }

  const clearConfig = async () => {
    if (saving || !storage?.configured) return
    setSaving(true)
    try {
      const saved = await noteApi.saveAttachmentStorage({
        kind: "",
        localDir: "",
        connectionId: "",
        pathPrefix: "",
        version: storage.version,
      })
      onSaved(saved)
      setConfirmClearOpen(false)
      toast.success("已清除文件转存配置")
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "清除配置失败")
    } finally {
      setSaving(false)
    }
  }

  const activeBrand =
    kind === STORAGE_KIND.S3 && selectedConn
      ? detectStorageProvider(selectedConn.endpoint)
      : null
  const HeaderBrandIcon = activeBrand?.icon ?? null
  const HeaderIcon = kind === STORAGE_KIND.S3 ? CloudUploadIcon : FolderSyncIcon

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-2 pr-6">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={activeBrand?.id ?? kind}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={PANEL_SWAP}
              className="inline-flex shrink-0 items-center justify-center"
            >
              {HeaderBrandIcon ? (
                <HeaderBrandIcon className="size-4" aria-hidden="true" />
              ) : (
                <HeaderIcon
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
              )}
            </motion.span>
          </AnimatePresence>
          <DialogTitle>文件转存存储</DialogTitle>
          <Badge
            variant={storage?.configured ? "success-light" : "warning-light"}
          >
            {storage?.configured ? "已配置" : "未配置"}
          </Badge>
        </div>
      </DialogHeader>

      <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
        {/* 可交互存储目标切换器 */}
        <div
          role="radiogroup"
          aria-label="存储类型"
          onKeyDown={handleKindKeyDown}
          className="grid grid-cols-2 gap-1 rounded-lg bg-muted/75 p-1"
        >
          {STORAGE_OPTIONS.map(({ value, label, icon: Icon }) => {
            const active = kind === value
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => selectKind(value)}
                className={cn(
                  "relative flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="note-storage-kind-indicator"
                    transition={SELECTION_SPRING}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-2xs ring-1 ring-border/60"
                  />
                )}
                <Icon
                  className="relative z-10 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span className="relative z-10 truncate">{label}</span>
              </button>
            )
          })}
        </div>

        {/* 配置面板即时交叉过渡：使用 popLayout 避免等待卡顿与多余留白 */}
        <div className="relative">
          <AnimatePresence mode="popLayout" initial={false}>
            {kind === STORAGE_KIND.S3 ? (
              <motion.div
                key="s3"
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -6 }}
                transition={PANEL_SWAP}
                className="flex min-w-0 flex-col gap-4"
              >
                <Field>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel>选择存储连接</FieldLabel>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={loadingConns}
                        onClick={reloadConnections}
                        aria-label="刷新存储连接"
                      >
                        <RefreshCwIcon
                          className={cn(
                            "size-3",
                            loadingConns && "animate-spin"
                          )}
                          aria-hidden="true"
                        />
                        <span>刷新</span>
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        nativeButton={false}
                        render={<Link to="/assets?view=connections" />}
                        onClick={onClose}
                      >
                        <span>管理连接</span>
                        <ArrowUpRightIcon
                          className="size-3"
                          aria-hidden="true"
                        />
                      </Button>
                    </div>
                  </div>

                  {loadingConns ? (
                    <div
                      role="status"
                      aria-label="正在加载存储连接"
                      className="flex flex-col gap-2"
                    >
                      <Skeleton className="h-14 w-full rounded-lg" />
                      <Skeleton className="h-14 w-full rounded-lg" />
                    </div>
                  ) : connsError ? (
                    <Alert variant="destructive">
                      <AlertCircleIcon aria-hidden="true" />
                      <AlertTitle>存储连接加载失败</AlertTitle>
                      <AlertDescription>{connsError}</AlertDescription>
                      <AlertAction>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={reloadConnections}
                        >
                          重试
                        </Button>
                      </AlertAction>
                    </Alert>
                  ) : connections.length > 0 ? (
                    <ScrollArea className="max-h-44">
                      <div
                        role="radiogroup"
                        aria-label="S3 存储连接列表"
                        className="flex flex-col gap-2 p-0.5"
                      >
                        {connections.map((conn) => {
                          const picked = conn.id === connectionId
                          const provider = detectStorageProvider(conn.endpoint)
                          const BrandIcon = provider?.icon ?? null
                          return (
                            <button
                              key={conn.id}
                              type="button"
                              role="radio"
                              aria-checked={picked}
                              onClick={() => {
                                setConnectionId(conn.id)
                                setFieldError(null)
                              }}
                              className={cn(
                                "group relative flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-[color,background-color,border-color,scale] outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transition-none",
                                picked
                                  ? "border-foreground/30 bg-muted/50"
                                  : "border-border bg-card hover:border-foreground/20 hover:bg-muted/30"
                              )}
                            >
                              {picked && (
                                <motion.span
                                  layoutId="note-storage-conn-indicator"
                                  transition={SELECTION_SPRING}
                                  aria-hidden="true"
                                  className="pointer-events-none absolute inset-0 rounded-lg ring-1 ring-foreground/15"
                                />
                              )}
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                {BrandIcon ? (
                                  <BrandIcon
                                    className="size-5 shrink-0"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <DatabaseIcon
                                    className="size-4 shrink-0 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                )}
                                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-sm font-medium text-foreground">
                                      {conn.name}
                                    </span>
                                    <Badge variant="outline">
                                      {conn.bucket}
                                    </Badge>
                                    {!conn.enabled ? (
                                      <Badge variant="warning-light">
                                        已停用
                                      </Badge>
                                    ) : conn.status === "error" ? (
                                      <Badge variant="destructive-light">
                                        连接异常
                                      </Badge>
                                    ) : null}
                                  </div>
                                  <span className="truncate font-mono text-xs text-muted-foreground">
                                    {conn.endpoint}
                                  </span>
                                </div>
                              </div>
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                                  picked
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-background group-hover:border-foreground/30"
                                )}
                              >
                                {picked && <CheckIcon className="size-3" />}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </ScrollArea>
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
                      <span>尚未配置 S3 存储连接，请先在资产中创建。</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        nativeButton={false}
                        render={<Link to="/assets?view=connections" />}
                        onClick={onClose}
                      >
                        前往添加
                      </Button>
                    </div>
                  )}
                </Field>

                <Field>
                  <FieldLabel htmlFor={`${id}-prefix`}>
                    目录前缀（可选）
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon align="inline-start">
                      <FolderTreeIcon className="size-3.5" aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                      id={`${id}-prefix`}
                      placeholder="notes/attachments"
                      value={pathPrefix}
                      onChange={(event) => setPathPrefix(event.target.value)}
                    />
                    {pathPrefix && (
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          size="icon-xs"
                          aria-label="清空目录前缀"
                          onClick={() => setPathPrefix("")}
                        >
                          <XIcon className="size-3" aria-hidden="true" />
                        </InputGroupButton>
                      </InputGroupAddon>
                    )}
                  </InputGroup>
                  {/* 快捷前缀预设 */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">
                      快捷填入
                    </span>
                    {PREFIX_PRESETS.map((preset) => {
                      const active = cleanPrefix === preset.value
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setPathPrefix(preset.value)}
                          className={cn(
                            "rounded-md border px-2 py-0.5 text-xs font-medium transition-[color,background-color,border-color,scale] outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transition-none",
                            active
                              ? "border-foreground/30 bg-secondary text-foreground"
                              : "border-border bg-background text-muted-foreground hover:border-foreground/20 hover:bg-muted/40 hover:text-foreground"
                          )}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </Field>
              </motion.div>
            ) : (
              <motion.div
                key="local"
                initial={{ opacity: 0, x: 6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 6 }}
                transition={PANEL_SWAP}
                className="flex min-w-0 flex-col gap-3.5"
              >
                <Field>
                  <FieldLabel htmlFor={`${id}-local`}>
                    本地绝对目录路径
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon align="inline-start">
                      <FolderOpenIcon className="size-3.5" aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                      id={`${id}-local`}
                      placeholder="输入本机绝对目录路径"
                      value={localDir}
                      aria-invalid={Boolean(fieldError)}
                      onChange={(event) => {
                        setLocalDir(event.target.value)
                        if (fieldError) setFieldError(null)
                      }}
                    />
                    {localDir && (
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          size="icon-xs"
                          aria-label="清空本地目录"
                          onClick={() => setLocalDir("")}
                        >
                          <XIcon className="size-3" aria-hidden="true" />
                        </InputGroupButton>
                      </InputGroupAddon>
                    )}
                  </InputGroup>
                </Field>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {fieldError && <FieldError>{fieldError}</FieldError>}

        {/* 可交互实时落盘路径预览 */}
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border/80 bg-muted/35 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              落盘路径预览
            </span>
            <div className="flex items-center gap-1">
              {(
                [
                  {
                    value: SAMPLE_FILE.IMAGE,
                    label: "图片",
                    icon: ImageIcon,
                  },
                  {
                    value: SAMPLE_FILE.DOCUMENT,
                    label: "文件",
                    icon: FileTextIcon,
                  },
                ] as const
              ).map(({ value, label, icon: Icon }) => {
                const active = sampleFile === value
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSampleFile(value)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "bg-background font-medium text-foreground ring-1 ring-border"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="size-3" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                )
              })}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={!fullPreviewPath}
                onClick={() => void copyPreviewPath()}
                aria-label="复制预览路径"
              >
                {copied ? (
                  <CheckIcon
                    className="size-3 text-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <CopyIcon className="size-3" aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>

          <div className="min-w-0 rounded-md bg-background/80 px-2.5 py-2 font-mono text-xs leading-relaxed break-all ring-1 ring-border/60">
            {kind === STORAGE_KIND.S3 ? (
              selectedConn ? (
                <motion.div
                  key={`${selectedConn.bucket}:${cleanPrefix}:${sampleFile}`}
                  initial={{ opacity: 0.7 }}
                  animate={{ opacity: 1 }}
                  transition={MICRO_REVEAL}
                  className="flex flex-wrap items-center gap-y-0.5"
                >
                  <span className="text-muted-foreground">s3://</span>
                  <span className="font-medium text-foreground">
                    {selectedConn.bucket}
                  </span>
                  <span className="text-muted-foreground">/</span>
                  {cleanPrefix && (
                    <>
                      <span className="rounded-sm bg-secondary px-1 text-foreground">
                        {cleanPrefix}
                      </span>
                      <span className="text-muted-foreground">/</span>
                    </>
                  )}
                  <span className="text-muted-foreground">2026/12/</span>
                  <span className="font-medium text-foreground">
                    {sampleFile}
                  </span>
                </motion.div>
              ) : (
                <span className="text-muted-foreground">
                  选择存储连接后实时预览上传路径
                </span>
              )
            ) : cleanLocalDir ? (
              <motion.div
                key={`${cleanLocalDir}:${sampleFile}`}
                initial={{ opacity: 0.7 }}
                animate={{ opacity: 1 }}
                transition={MICRO_REVEAL}
                className="flex flex-wrap items-center gap-y-0.5"
              >
                <span className="rounded-sm bg-secondary px-1 text-foreground">
                  {cleanLocalDir}
                </span>
                <span className="text-muted-foreground">/2026/12/</span>
                <span className="font-medium text-foreground">
                  {sampleFile}
                </span>
              </motion.div>
            ) : (
              <span className="text-muted-foreground">
                输入本地目录后实时预览保存路径
              </span>
            )}
          </div>
        </div>

        <DialogFooter className="sm:items-center">
          {storage?.configured && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => setConfirmClearOpen(true)}
              className="mr-auto text-muted-foreground hover:text-destructive"
            >
              清除配置
            </Button>
          )}
          {isDirty && (
            <span
              role="status"
              className="text-xs text-muted-foreground sm:mr-1"
            >
              有未保存更改
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving && <Spinner className="size-3.5" />}
            {saving ? "保存中…" : "保存配置"}
          </Button>
        </DialogFooter>
      </form>

      <AlertDialog
        open={confirmClearOpen}
        onOpenChange={(next) => {
          if (!saving) setConfirmClearOpen(next)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清除文件转存配置？</AlertDialogTitle>
            <AlertDialogDescription>
              清除后，后续在笔记中粘贴或拖入的图片与文件将不再自动转存，已有附件链接不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={saving}
              onClick={() => void clearConfig()}
            >
              {saving && <Spinner className="size-3.5" />}
              确认清除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
