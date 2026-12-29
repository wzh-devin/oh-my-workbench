import { useEffect, useRef, useState, type DragEvent } from "react"
import { cn } from "cn"
import {
  ArrowUpDownIcon,
  ChevronDownIcon,
  FilesIcon,
  PauseIcon,
  PlayIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { createFilterQuery } from "@workbench/rules-react/query"
import { RuleFilters } from "@workbench/rules-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { EmptyState } from "@/features/workbench/components/components"
import { formatSize } from "@/features/workbench/model/model"
import { droppedFiles } from "../../model/file-drop"
import { useAssets } from "../../model/store"
import {
  filterUploadTasks,
  uploadFilterFields,
} from "../../model/upload-filters"
import {
  cancelUpload,
  clearFinishedUploads,
  continueUpload,
  dismissUpload,
  getUploadTasks,
  pauseUpload,
  refreshUpload,
  resumeUpload,
  useUploadQueue,
  type UploadTask,
} from "../../model/upload-queue"
import { UploadTaskRow } from "./upload-task-row"

const TRANSFER_GROUP = {
  ALL: "all",
  ACTIVE: "active",
  ATTENTION: "attention",
  FINISHED: "finished",
} as const
type TransferGroup = (typeof TRANSFER_GROUP)[keyof typeof TRANSFER_GROUP]

const GROUP_ORDER: TransferGroup[] = [
  TRANSFER_GROUP.ALL,
  TRANSFER_GROUP.ACTIVE,
  TRANSFER_GROUP.ATTENTION,
  TRANSFER_GROUP.FINISHED,
]

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const DOCK_TRANSITION = { duration: 0.2, ease: REVEAL_EASE }
const SWAP_TRANSITION = { duration: 0.15, ease: REVEAL_EASE }
const OVERLAY_TRANSITION = { duration: 0.1, ease: REVEAL_EASE }
const TAB_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 按用户需要做的事归类：需处理的任务必须由用户操作才能继续。 */
const groupOf = (task: UploadTask): TransferGroup =>
  task.status === "completed" || task.status === "cancelled"
    ? TRANSFER_GROUP.FINISHED
    : task.status === "error" ||
        task.status === "conflict" ||
        (task.status === "paused" && task.needsFile)
      ? TRANSFER_GROUP.ATTENTION
      : TRANSFER_GROUP.ACTIVE

// 需处理置顶，其次是正在传输、排队、暂停；已结束放最后且新记录在前。
const rankOf = (task: UploadTask) => {
  const group = groupOf(task)
  if (group === TRANSFER_GROUP.ATTENTION) return 0
  if (group === TRANSFER_GROUP.FINISHED) return 4
  return task.status === "queued" ? 2 : task.status === "paused" ? 3 : 1
}

/** 剩余时间只保留用户关心的粒度。 */
const formatEta = (seconds: number) => {
  if (seconds < 60) return "不到 1 分钟"
  const minutes = Math.ceil(seconds / 60)
  return minutes < 60
    ? `${minutes} 分钟`
    : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

/** 右下角非阻断悬浮传输坞：可折叠为紧凑进度条，拖入文件支持在当前目录直接上传。 */
export function UploadTransfers({
  open,
  onOpenChange,
  onUpload,
  directDropLabel,
  onDirectDrop,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onUpload: (files?: File[]) => void
  directDropLabel?: string
  onDirectDrop?: (files: File[]) => Promise<void>
}) {
  const tasks = useUploadQueue()
  const { busyIds, overview } = useAssets()
  const [tab, setTab] = useState<TransferGroup>(TRANSFER_GROUP.ALL)
  const [tabDirection, setTabDirection] = useState<1 | -1>(1)
  const [collapsed, setCollapsed] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [query, setQuery] = useState(createFilterQuery)
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const [rate, setRate] = useState(0)
  const [dragDepth, setDragDepth] = useState(0)
  const [dropping, setDropping] = useState(false)
  const reselectInput = useRef<HTMLInputElement>(null)
  const reselect = useRef<{ id: string; name?: string }>({ id: "" })

  const unfinished = tasks.filter(
    (task) => groupOf(task) !== TRANSFER_GROUP.FINISHED
  )
  const attentionCount = tasks.filter(
    (task) => groupOf(task) === TRANSFER_GROUP.ATTENTION
  ).length
  const uploading = tasks.some((task) => task.status === "uploading")
  const totalBytes = unfinished.reduce((sum, task) => sum + task.size, 0)
  const sentBytes = unfinished.reduce(
    (sum, task) =>
      sum +
      (task.status === "verifying" ? task.size : task.size * task.progress),
    0
  )
  const percent = totalBytes ? Math.round((sentBytes / totalBytes) * 100) : 0
  const pausable = tasks.filter((task) =>
    ["queued", "hashing", "uploading"].includes(task.status)
  )
  // 需要重新选择原文件的任务无法批量恢复，只能逐个处理。
  const resumable = tasks.filter(
    (task) =>
      (task.status === "paused" || task.status === "error") && !task.needsFile
  )
  const finishedCount = tasks.length - unfinished.length

  // 打开面板时确保处于展开态，避免外部触发打开后仍停留在折叠状态。
  useEffect(() => {
    if (open) {
      setCollapsed(false)
      setDragDepth(0)
    }
  }, [open])

  // 速率只在面板打开且有字节传输时采样，按任务累计增量避免完成或重置造成负值。
  useEffect(() => {
    if (!open || !uploading) return
    const sample = () =>
      new Map(
        getUploadTasks()
          .filter((task) => task.status === "uploading")
          .map((task) => [task.id, task.size * task.progress])
      )
    let last = sample()
    let smoothed = 0
    const timer = setInterval(() => {
      if (document.visibilityState === "hidden") return
      const next = sample()
      let delta = 0
      next.forEach((bytes, id) => {
        delta += Math.max(0, bytes - (last.get(id) ?? bytes))
      })
      last = next
      smoothed = smoothed ? smoothed * 0.7 + delta * 0.3 : delta
      setRate(smoothed)
    }, 1000)
    return () => {
      clearInterval(timer)
      setRate(0)
    }
  }, [open, uploading])

  const filtered = filterUploadTasks(tasks, query, search)
    .map((task, index) => ({ task, index }))
    .sort(
      (a, b) =>
        rankOf(a.task) - rankOf(b.task) ||
        (groupOf(a.task) === TRANSFER_GROUP.FINISHED
          ? b.index - a.index
          : a.index - b.index)
    )
    .map(({ task }) => task)

  const groups = [
    { value: TRANSFER_GROUP.ALL, label: "全部", records: filtered },
    { value: TRANSFER_GROUP.ACTIVE, label: "进行中" },
    { value: TRANSFER_GROUP.ATTENTION, label: "需处理" },
    { value: TRANSFER_GROUP.FINISHED, label: "已结束" },
  ].map((group) => ({
    ...group,
    records:
      group.records ?? filtered.filter((task) => groupOf(task) === group.value),
  }))
  const activeGroup = groups.find((group) => group.value === tab) ?? groups[0]
  const hasFilters = !!search || query.rules.length > 0
  const dragging = dragDepth > 0

  const selectTab = (next: TransferGroup) => {
    if (next === tab) return
    setTabDirection(
      GROUP_ORDER.indexOf(next) >= GROUP_ORDER.indexOf(tab) ? 1 : -1
    )
    setTab(next)
  }
  const resetFilters = () => {
    setSearch("")
    setQuery(createFilterQuery())
  }
  const openUploadPicker = (files?: File[]) => {
    selectTab(TRANSFER_GROUP.ALL)
    resetFilters()
    onUpload(files)
  }
  const handleDropFiles = async (files: File[]) => {
    if (!files.length) return
    selectTab(TRANSFER_GROUP.ALL)
    resetFilters()
    setCollapsed(false)
    if (onDirectDrop) {
      setDropping(true)
      try {
        await onDirectDrop(files)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "加入上传队列失败")
      } finally {
        setDropping(false)
      }
      return
    }
    onUpload(files)
  }
  const perform = async (
    ids: string[],
    action: (id: string) => Promise<unknown>
  ) => {
    setPendingIds((current) => [...current, ...ids])
    const results = await Promise.allSettled(ids.map(action))
    setPendingIds((current) => current.filter((id) => !ids.includes(id)))
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    )
    // 批量操作合并提示，避免逐条失败刷屏。
    if (failures.length === 1)
      toast.error(
        failures[0].reason instanceof Error
          ? failures[0].reason.message
          : "传输操作失败"
      )
    else if (failures.length) toast.error(`${failures.length} 个任务操作失败`)
  }
  const resume = (id: string, needsFile: boolean, name?: string) => {
    if (needsFile) {
      reselect.current = { id, name }
      reselectInput.current?.click()
    } else
      void perform([id], () =>
        name === undefined ? resumeUpload(id) : continueUpload(id, name)
      )
  }
  const isFileDrag = (event: DragEvent) =>
    event.dataTransfer.types.includes("Files")

  const statusSummary = uploading
    ? rate > 0
      ? `${percent}% · ${formatSize(rate)}/s · 约 ${formatEta((totalBytes - sentBytes) / rate)}`
      : `${unfinished.length} 个文件上传中 · ${percent}%`
    : attentionCount > 0
      ? `${attentionCount} 项需处理`
      : unfinished.length > 0
        ? `${unfinished.length} 个未完成 · ${formatSize(sentBytes)} / ${formatSize(totalBytes)}`
        : finishedCount > 0
          ? `已完成 ${finishedCount} 项`
          : directDropLabel
            ? `当前目录：${directDropLabel}`
            : "暂无任务"
  const statusKey = uploading
    ? "uploading"
    : attentionCount > 0
      ? "attention"
      : unfinished.length > 0
        ? "unfinished"
        : finishedCount > 0
          ? "finished"
          : "idle"

  return (
    <>
      <Button
        type="button"
        size={unfinished.length || attentionCount ? "sm" : "icon-sm"}
        variant={open ? "secondary" : "ghost"}
        title="传输任务"
        aria-expanded={open && !collapsed}
        onClick={() => {
          if (!open) {
            setCollapsed(false)
            onOpenChange(true)
          } else if (collapsed) {
            setCollapsed(false)
          } else {
            onOpenChange(false)
          }
        }}
      >
        {uploading || dropping ? (
          <Spinner aria-hidden="true" />
        ) : (
          <ArrowUpDownIcon aria-hidden="true" />
        )}
        <span className="sr-only">传输</span>
        {uploading ? (
          <span className="tabular-nums">{percent}%</span>
        ) : attentionCount > 0 ? (
          <span className="text-destructive tabular-nums">
            {attentionCount}
          </span>
        ) : unfinished.length > 0 ? (
          <span className="tabular-nums">{unfinished.length}</span>
        ) : null}
      </Button>

      <AnimatePresence>
        {open && (
          <motion.section
            aria-label="传输任务面板"
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={DOCK_TRANSITION}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.defaultPrevented) {
                event.stopPropagation()
                onOpenChange(false)
              }
            }}
            className="fixed right-4 bottom-4 z-40 w-[min(27rem,calc(100vw-2rem))] rounded-xl shadow-lg"
          >
            <Card
              size="sm"
              className="relative gap-0 py-0"
              onDragEnter={(event) => {
                if (isFileDrag(event)) setDragDepth((depth) => depth + 1)
              }}
              onDragLeave={(event) => {
                if (isFileDrag(event))
                  setDragDepth((depth) => Math.max(0, depth - 1))
              }}
              onDragOver={(event) => {
                if (isFileDrag(event)) event.preventDefault()
              }}
              onDrop={(event) => {
                if (!isFileDrag(event)) return
                event.preventDefault()
                setDragDepth(0)
                const transfer = event.dataTransfer
                void droppedFiles(transfer)
                  .then((files) => handleDropFiles(files))
                  .catch((error: unknown) =>
                    toast.error(
                      error instanceof Error
                        ? error.message
                        : "读取拖入文件失败"
                    )
                  )
              }}
            >
              <CardHeader className="items-center py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  {uploading || dropping ? (
                    <Spinner
                      className="shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  ) : (
                    <ArrowUpDownIcon
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <CardTitle className="truncate">传输任务</CardTitle>
                    <CardDescription className="truncate text-xs">
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                          key={statusKey}
                          initial={{ opacity: 0, y: 2 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -2 }}
                          transition={SWAP_TRANSITION}
                          className={cn(
                            "block truncate tabular-nums",
                            attentionCount > 0 && !uploading
                              ? "text-destructive"
                              : "text-muted-foreground"
                          )}
                        >
                          {statusSummary}
                        </motion.span>
                      </AnimatePresence>
                    </CardDescription>
                  </div>
                </div>
                <CardAction className="flex items-center gap-0.5 self-center">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={
                            collapsed ? "展开传输面板" : "收起传输面板"
                          }
                          aria-expanded={!collapsed}
                          onClick={() => setCollapsed((value) => !value)}
                        />
                      }
                    >
                      <ChevronDownIcon
                        aria-hidden="true"
                        className={cn(
                          "transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                          collapsed && "rotate-180"
                        )}
                      />
                    </TooltipTrigger>
                    <TooltipContent>
                      {collapsed ? "展开" : "收起"}
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label="关闭传输面板"
                          onClick={() => onOpenChange(false)}
                        />
                      }
                    >
                      <XIcon aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent>关闭</TooltipContent>
                  </Tooltip>
                </CardAction>
              </CardHeader>

              <div
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                  unfinished.length > 0
                    ? "grid-rows-[1fr] opacity-100"
                    : "grid-rows-[0fr] opacity-0"
                )}
                aria-hidden={unfinished.length === 0}
              >
                <div className="min-h-0 overflow-hidden">
                  <div className="px-3 pb-2.5">
                    <Progress aria-label="总体上传进度" value={percent} />
                  </div>
                </div>
              </div>

              <div
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                  collapsed
                    ? "grid-rows-[0fr] opacity-0"
                    : "grid-rows-[1fr] opacity-100"
                )}
                aria-hidden={collapsed}
                inert={collapsed || undefined}
              >
                <div className="min-h-0 overflow-hidden border-t">
                  <AnimatePresence mode="wait" initial={false}>
                    {!tasks.length ? (
                      <motion.div
                        key="empty"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={SWAP_TRANSITION}
                      >
                        <CardContent className="flex flex-col items-center justify-center gap-3 py-8 text-center">
                          <FilesIcon
                            className="size-8 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <div className="flex flex-col gap-0.5">
                            <span className="text-sm font-medium">
                              {directDropLabel
                                ? `拖入文件直接上传至「${directDropLabel}」`
                                : "拖入文件或文件夹即可上传"}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              关闭或收起面板不影响后台传输
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openUploadPicker()}
                          >
                            <UploadIcon aria-hidden="true" />
                            选择文件
                          </Button>
                        </CardContent>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="tasks"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={SWAP_TRANSITION}
                        className="flex flex-col"
                      >
                        <Tabs
                          value={tab}
                          onValueChange={(value) =>
                            selectTab(value as TransferGroup)
                          }
                          className="gap-0"
                        >
                          <div className="flex items-center justify-between gap-2 border-b px-3">
                            <TabsList variant="line" className="min-w-0 p-0">
                              {groups.map(({ value, label, records }) => {
                                const active = value === tab
                                return (
                                  <TabsTrigger
                                    key={value}
                                    value={value}
                                    className="py-2 after:hidden"
                                  >
                                    {label}
                                    <span
                                      className={
                                        value === TRANSFER_GROUP.ATTENTION &&
                                        records.length
                                          ? "text-xs text-destructive tabular-nums"
                                          : "text-xs text-muted-foreground tabular-nums"
                                      }
                                    >
                                      {records.length}
                                    </span>
                                    {active && (
                                      <motion.span
                                        layoutId="upload-transfer-tab-indicator"
                                        transition={TAB_SPRING}
                                        className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-foreground"
                                      />
                                    )}
                                  </TabsTrigger>
                                )
                              })}
                            </TabsList>
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Button
                                    type="button"
                                    size="icon-sm"
                                    variant={
                                      searchOpen || hasFilters
                                        ? "secondary"
                                        : "ghost"
                                    }
                                    aria-label="搜索和筛选传输"
                                    aria-expanded={searchOpen}
                                    onClick={() =>
                                      setSearchOpen((value) => !value)
                                    }
                                  />
                                }
                              >
                                <SearchIcon aria-hidden="true" />
                              </TooltipTrigger>
                              <TooltipContent>搜索和筛选</TooltipContent>
                            </Tooltip>
                          </div>

                          <div
                            className={cn(
                              "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                              searchOpen
                                ? "grid-rows-[1fr] opacity-100"
                                : "grid-rows-[0fr] opacity-0"
                            )}
                            aria-hidden={!searchOpen}
                            inert={!searchOpen || undefined}
                          >
                            <div className="min-h-0 overflow-hidden">
                              <div className="flex min-w-0 items-center gap-2 border-b px-3 py-2">
                                <InputGroup className="min-w-0 flex-1">
                                  <InputGroupAddon>
                                    <SearchIcon aria-hidden="true" />
                                  </InputGroupAddon>
                                  <InputGroupInput
                                    aria-label="搜索传输文件"
                                    placeholder="搜索文件名"
                                    value={search}
                                    onChange={(event) =>
                                      setSearch(event.target.value)
                                    }
                                  />
                                </InputGroup>
                                <RuleFilters
                                  fields={uploadFilterFields(
                                    overview.connections
                                  )}
                                  query={query}
                                  onQueryChange={setQuery}
                                />
                              </div>
                            </div>
                          </div>

                          <div
                            role="tabpanel"
                            className="flex max-h-[min(21rem,calc(100dvh-16rem))] min-h-0 flex-col"
                          >
                            <div className="min-h-0 flex-1 scroll-content overflow-y-auto px-3">
                              <AnimatePresence mode="wait" initial={false}>
                                <motion.div
                                  key={activeGroup.value}
                                  initial={{
                                    opacity: 0,
                                    x: tabDirection * 6,
                                  }}
                                  animate={{ opacity: 1, x: 0 }}
                                  exit={{
                                    opacity: 0,
                                    x: -tabDirection * 6,
                                  }}
                                  transition={SWAP_TRANSITION}
                                >
                                  {activeGroup.records.length ? (
                                    <ul
                                      className="divide-y"
                                      aria-label={`${activeGroup.label}传输`}
                                    >
                                      <AnimatePresence initial={false}>
                                        {activeGroup.records.map((task) => (
                                          <UploadTaskRow
                                            key={task.id}
                                            task={task}
                                            pending={
                                              pendingIds.includes(task.id) ||
                                              busyIds.includes(
                                                `upload-control:${task.id}`
                                              )
                                            }
                                            onPause={() =>
                                              void perform(
                                                [task.id],
                                                pauseUpload
                                              )
                                            }
                                            onResume={() =>
                                              resume(task.id, task.needsFile)
                                            }
                                            onContinue={(name) =>
                                              resume(
                                                task.id,
                                                task.needsFile,
                                                name
                                              )
                                            }
                                            onCancel={() =>
                                              void perform(
                                                [task.id],
                                                cancelUpload
                                              )
                                            }
                                            onRefresh={() =>
                                              void perform(
                                                [task.id],
                                                refreshUpload
                                              )
                                            }
                                            onDismiss={() =>
                                              dismissUpload(task.id)
                                            }
                                          />
                                        ))}
                                      </AnimatePresence>
                                    </ul>
                                  ) : (
                                    <div className="flex items-center justify-center py-6">
                                      <EmptyState
                                        title={
                                          hasFilters
                                            ? "没有匹配的传输"
                                            : activeGroup.value ===
                                                TRANSFER_GROUP.ATTENTION
                                              ? "没有需要处理的传输"
                                              : `暂无${activeGroup.label}的传输`
                                        }
                                        action={
                                          hasFilters ? "清除筛选" : "查看全部"
                                        }
                                        onAction={() =>
                                          hasFilters
                                            ? resetFilters()
                                            : selectTab(TRANSFER_GROUP.ALL)
                                        }
                                      />
                                    </div>
                                  )}
                                </motion.div>
                              </AnimatePresence>
                            </div>
                          </div>
                        </Tabs>

                        <CardFooter className="justify-between gap-2 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {!!pausable.length && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  void perform(
                                    pausable.map((task) => task.id),
                                    pauseUpload
                                  )
                                }
                              >
                                <PauseIcon aria-hidden="true" />
                                全部暂停
                              </Button>
                            )}
                            {!!resumable.length && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  void perform(
                                    resumable.map((task) => task.id),
                                    (id) => resumeUpload(id)
                                  )
                                }
                              >
                                <PlayIcon aria-hidden="true" />
                                全部继续
                              </Button>
                            )}
                            {!!finishedCount && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={clearFinishedUploads}
                              >
                                <Trash2Icon aria-hidden="true" />
                                清除已结束
                              </Button>
                            )}
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openUploadPicker()}
                          >
                            <UploadIcon aria-hidden="true" />
                            上传文件
                          </Button>
                        </CardFooter>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <AnimatePresence>
                {dragging && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={OVERLAY_TRANSITION}
                    className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-card/95 p-3"
                  >
                    <div className="flex size-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-foreground/25 px-4 py-6 text-center">
                      <UploadIcon
                        className="size-6 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="text-sm font-medium">
                        {directDropLabel
                          ? `松开直接上传至「${directDropLabel}」`
                          : "松开以选择目录上传"}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </Card>

            <input
              ref={reselectInput}
              type="file"
              className="sr-only"
              aria-label="选择续传原文件"
              onChange={(event) => {
                const file = event.target.files?.[0]
                const { id, name } = reselect.current
                if (file)
                  void perform([id], () =>
                    name === undefined
                      ? resumeUpload(id, file)
                      : continueUpload(id, name, file)
                  )
                event.target.value = ""
              }}
            />
          </motion.section>
        )}
      </AnimatePresence>
    </>
  )
}
