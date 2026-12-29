import type { ReactNode } from "react"
import {
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { Badge } from "@/components/reui/badge"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatSize } from "@/features/workbench/model/model"
import type { UploadTask } from "../../model/upload-queue"
import { uploadStatusLabels } from "../../model/upload-filters"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const ROW_TRANSITION = { duration: 0.15, ease: REVEAL_EASE }

/** 行内图标操作，提示文字同时作为无障碍名称。 */
function IconAction({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** 单行展示文件、进度与可用操作；字节传完仍需服务端确认，不能提前显示完成。 */
export function UploadTaskRow({
  task,
  pending,
  onPause,
  onResume,
  onCancel,
  onRefresh,
  onContinue,
  onDismiss,
}: {
  task: UploadTask
  pending: boolean
  onPause: () => void
  onResume: () => void
  onCancel: () => void
  onRefresh: () => void
  onContinue: (name: string) => void
  onDismiss: () => void
}) {
  const finished = task.status === "completed" || task.status === "cancelled"
  const conflict = task.status === "conflict"
  const transferring =
    task.status === "uploading" || task.status === "verifying"
  const canPause = ["queued", "hashing", "uploading"].includes(task.status)
  const confirming = task.status === "verifying" || task.status === "cleaning"
  // 暂停且文件仍在内存时只需一键恢复；其余恢复路径需要用户明确选择动作。
  const quickResume = task.status === "paused" && !task.needsFile
  const recoverLabel = task.needsFile
    ? "选择原文件"
    : task.serverStatus === "closed" || task.status === "cancelled"
      ? "重新上传"
      : "重试"
  const canRecover =
    !quickResume && ["paused", "error", "cancelled"].includes(task.status)
  const phase =
    task.status === "cleaning" && task.cancelRequested
      ? "取消中"
      : uploadStatusLabels[task.status]
  const progress =
    task.status === "completed" || task.status === "verifying"
      ? 100
      : Math.min(100, Math.max(0, Math.round(task.progress * 100)))
  const showProgress = !finished && !conflict && task.status !== "error"

  return (
    <motion.li
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={ROW_TRANSITION}
      className="flex min-w-0 flex-col gap-2 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <FileTypeIcon file={task} size="sm" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm" title={task.name}>
            {task.name}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {transferring || (task.status === "paused" && progress > 0)
              ? `${formatSize((task.size * progress) / 100)} / ${formatSize(task.size)} · ${progress}%`
              : formatSize(task.size)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/* 传输中由进度条表达状态，其余状态需要明确标识。 */}
          <AnimatePresence initial={false} mode="wait">
            {!transferring && (
              <motion.div
                key={phase}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={ROW_TRANSITION}
              >
                <Badge
                  role="status"
                  variant={
                    task.status === "completed"
                      ? "success-light"
                      : task.status === "error"
                        ? "destructive-light"
                        : task.status === "paused" || conflict
                          ? "warning-light"
                          : task.status === "cancelled"
                            ? "secondary"
                            : "primary-light"
                  }
                >
                  {phase}
                </Badge>
              </motion.div>
            )}
          </AnimatePresence>
          {canRecover && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={onResume}
            >
              {task.needsFile ? (
                <PlayIcon aria-hidden="true" />
              ) : (
                <RotateCcwIcon aria-hidden="true" />
              )}
              {recoverLabel}
            </Button>
          )}
          {canPause && (
            <IconAction label="暂停" disabled={pending} onClick={onPause}>
              <PauseIcon aria-hidden="true" />
            </IconAction>
          )}
          {quickResume && (
            <IconAction label="继续" disabled={pending} onClick={onResume}>
              <PlayIcon aria-hidden="true" />
            </IconAction>
          )}
          {(confirming || task.status === "error") && (
            <IconAction
              label="刷新状态"
              disabled={pending || !task.serverId}
              onClick={onRefresh}
            >
              <RefreshCwIcon aria-hidden="true" />
            </IconAction>
          )}
          {finished ? (
            <IconAction
              label="从列表移除"
              disabled={pending}
              onClick={onDismiss}
            >
              <XIcon aria-hidden="true" />
            </IconAction>
          ) : (
            task.status !== "cleaning" && (
              <IconAction
                label="取消上传"
                disabled={pending}
                onClick={onCancel}
              >
                <XIcon aria-hidden="true" />
              </IconAction>
            )
          )}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {showProgress && (
          <motion.div
            key="progress"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={ROW_TRANSITION}
          >
            <Progress aria-label={`${task.name}：${phase}`} value={progress} />
          </motion.div>
        )}
        {task.error && (
          <motion.p
            key="error"
            role="status"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={ROW_TRANSITION}
            className="line-clamp-2 text-xs text-destructive"
            title={task.error}
          >
            {task.error}
          </motion.p>
        )}
        {conflict && (
          <motion.form
            key="conflict"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={ROW_TRANSITION}
            className="flex min-w-0 items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              onContinue(
                String(new FormData(event.currentTarget).get("name") ?? "")
              )
            }}
          >
            <Input
              key={task.suggestedName}
              name="name"
              aria-label={`上传名称：${task.name}`}
              placeholder="输入上传后的文件名"
              defaultValue={task.suggestedName ?? task.name}
              required
              disabled={pending}
              className="min-w-0 flex-1"
            />
            <Button type="submit" size="sm" disabled={pending}>
              <PlayIcon aria-hidden="true" />
              用新名称上传
            </Button>
          </motion.form>
        )}
      </AnimatePresence>
    </motion.li>
  )
}
