import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { JOB_STATUS, SERVICE_ACTION } from "@workbench/agent-tools/enums"
import {
  CheckIcon,
  CopyIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
  SquareIcon,
  TerminalIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  Artifact,
  ArtifactActions,
  ArtifactClose,
  ArtifactContent,
  ArtifactHeader,
  ArtifactTitle,
} from "@/components/ai-elements/artifact"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import {
  workspaceApi,
  type WorkspaceService,
  type WorkspaceServiceAction,
} from "../../api/workspace-api"

const pollMs = 1500
const displayLimit = 64 * 1024

export const SERVICE_STATUS_META = {
  [JOB_STATUS.STARTING]: { label: "启动中", variant: "info-light" },
  [JOB_STATUS.RUNNING]: { label: "运行中", variant: "success-light" },
  [JOB_STATUS.PAUSED]: { label: "已暂停", variant: "warning-light" },
  [JOB_STATUS.COMPLETED]: { label: "已退出", variant: "secondary" },
  [JOB_STATUS.FAILED]: { label: "异常退出", variant: "destructive-light" },
  [JOB_STATUS.CANCELLED]: { label: "已终止", variant: "secondary" },
  [JOB_STATUS.TIMED_OUT]: { label: "已超时", variant: "warning-light" },
  [JOB_STATUS.INTERRUPTED]: { label: "已中断", variant: "warning-light" },
} as const

/** Shares icon-only lifecycle controls between the resource card row and the right service drawer header. */
export function ServiceActions({
  workspaceId,
  service,
  size = "icon-sm",
  onChange,
  onKilled,
}: {
  workspaceId: string
  service: WorkspaceService
  size?: "icon-xs" | "icon-sm"
  onChange: () => void
  onKilled: (jobId: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [confirmKill, setConfirmKill] = useState(false)
  const running = service.status === JOB_STATUS.RUNNING
  const paused = service.status === JOB_STATUS.PAUSED
  const starting = service.status === JOB_STATUS.STARTING

  /** Waits for the daemon receipt before syncing list state or removing a killed service. */
  const control = async (action: WorkspaceServiceAction) => {
    if (busy) return
    setBusy(true)
    try {
      await workspaceApi.controlService(workspaceId, service.jobId, action)
      if (action === SERVICE_ACTION.KILL) {
        onKilled(service.jobId)
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "服务操作失败")
    } finally {
      setBusy(false)
      setConfirmKill(false)
      onChange()
    }
  }

  return (
    <div
      className={
        size === "icon-xs"
          ? "flex shrink-0 items-center gap-0.5"
          : "flex shrink-0 items-center gap-1"
      }
      role="group"
      aria-label={`${service.serviceName}操作`}
      aria-busy={busy}
    >
      {(running || paused) && (
        <Button
          type="button"
          variant="ghost"
          size={size}
          aria-label={paused ? "恢复" : "暂停"}
          title={paused ? "恢复" : "暂停"}
          className="text-muted-foreground hover:text-foreground"
          disabled={busy}
          onClick={() =>
            void control(paused ? SERVICE_ACTION.RESUME : SERVICE_ACTION.PAUSE)
          }
        >
          {paused ? (
            <PlayIcon aria-hidden="true" />
          ) : (
            <PauseIcon aria-hidden="true" />
          )}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size={size}
        aria-label="重启"
        title="重启"
        className="text-muted-foreground hover:text-foreground"
        disabled={busy || starting}
        onClick={() => void control(SERVICE_ACTION.RESTART)}
      >
        <RotateCwIcon aria-hidden="true" />
      </Button>
      {(running || paused || starting) && (
        <AlertDialog
          open={confirmKill}
          onOpenChange={(next) => {
            if (!busy) setConfirmKill(next)
          }}
        >
          <AlertDialogTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size={size}
                aria-label="强制终止"
                title="强制终止"
                className="text-muted-foreground hover:text-destructive"
                disabled={busy}
              />
            }
          >
            <SquareIcon aria-hidden="true" />
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>强制终止服务？</AlertDialogTitle>
              <AlertDialogDescription>
                “{service.serviceName}”及其子进程会立即终止，并从服务列表中移除。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={busy}
                onClick={() => void control(SERVICE_ACTION.KILL)}
              >
                强制终止
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  )
}

/** Follows the selected service's log cursor in a full-height scrollable pane with copy and retry support. */
function ServiceLog({
  workspaceId,
  serviceId,
}: {
  workspaceId: string
  serviceId: string
}) {
  const [revision, setRevision] = useState(0)
  const [output, setOutput] = useState("")
  const [omitted, setOmitted] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const log = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  const copyTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    let position: { cursor: number; logVersion: number } | null = null
    let text = ""
    let clipped = false
    /** Reads one page at a time so requests and log updates stay ordered. */
    const poll = async () => {
      try {
        const page = await workspaceApi.serviceLog(
          workspaceId,
          serviceId,
          position,
          controller.signal
        )
        if (controller.signal.aborted) return
        if (!position || position.logVersion !== page.logVersion) {
          text = ""
          clipped = page.cursor > 0
        }
        position = { cursor: page.nextCursor, logVersion: page.logVersion }
        text += page.frames.map((frame) => frame.data).join("")
        if (text.length > displayLimit) {
          clipped = true
          const cutoff = text.length - displayLimit
          const boundary = text.indexOf("\n", cutoff)
          text = text.slice(boundary === -1 ? cutoff : boundary + 1)
        }
        setOutput(text)
        setOmitted(clipped || page.outputIncomplete)
        setLoading(false)
        timer = window.setTimeout(poll, page.hasMore ? 100 : pollMs)
      } catch (cause) {
        if (controller.signal.aborted) return
        setError(cause instanceof Error ? cause.message : "无法读取服务日志")
        setLoading(false)
      }
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [workspaceId, serviceId, revision])

  useLayoutEffect(() => {
    if (follow.current && log.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [output])

  const handleCopy = useCallback(async () => {
    if (!output) return
    try {
      await navigator.clipboard.writeText(output)
      setCopied(true)
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => {
        setCopied(false)
        copyTimer.current = null
      }, 1500)
    } catch {
      toast.error("复制失败，请检查剪贴板权限")
    }
  }, [output])

  return (
    <section
      aria-label="服务日志"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">服务日志</h3>
        <div className="flex items-center gap-2">
          {omitted && (
            <span className="text-xs text-muted-foreground">
              仅显示最近的可用日志
            </span>
          )}
          {output && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={copied ? "已复制日志" : "复制日志"}
              title={copied ? "已复制日志" : "复制日志"}
              onClick={() => void handleCopy()}
            >
              {copied ? (
                <CheckIcon aria-hidden="true" />
              ) : (
                <CopyIcon aria-hidden="true" />
              )}
            </Button>
          )}
        </div>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {loading && (
          <div
            role="status"
            aria-label="正在加载日志"
            className="flex flex-col gap-2 p-3"
          >
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-5/6" />
          </div>
        )}
        {output && (
          <pre
            ref={log}
            aria-label="日志输出"
            tabIndex={0}
            className="min-h-0 flex-1 overflow-auto overscroll-contain bg-muted/40 px-3 py-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap focus-visible:outline-ring"
            onScroll={(event) => {
              const element = event.currentTarget
              follow.current =
                element.scrollHeight -
                  element.scrollTop -
                  element.clientHeight <
                16
            }}
          >
            {output}
          </pre>
        )}
        {!loading && !error && !output && (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-sm text-muted-foreground">
            <p>暂无日志输出</p>
          </div>
        )}
        {error && (
          <div role="alert" className="flex flex-col items-start gap-2 p-4">
            <p className="text-sm text-destructive">{error}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError("")
                setLoading(true)
                setRevision((value) => value + 1)
              }}
            >
              重新载入日志
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}

/** Displays a workspace service's status, inline header controls and live logs inside the right preview drawer. */
export function AgentServiceDetails({
  workspaceId,
  service,
  statusError,
  onChange,
  onKilled,
  onClose,
}: {
  workspaceId: string
  service: WorkspaceService
  statusError?: string
  onChange: () => void
  onKilled: (jobId: string) => void
  onClose: () => void
}) {
  const status = SERVICE_STATUS_META[service.status]

  return (
    <Artifact role="region" aria-label={`服务 ${service.serviceName}`}>
      <ArtifactHeader className="flex-wrap">
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <ArtifactTitle
            className="min-w-0 truncate"
            title={service.serviceName}
          >
            {service.serviceName}
          </ArtifactTitle>
          <Badge variant={status.variant}>{status.label}</Badge>
          {service.exitCode != null && service.exitCode >= 0 && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              退出码 {service.exitCode}
            </span>
          )}
        </div>
        <ArtifactActions className="ml-auto">
          <ServiceActions
            workspaceId={workspaceId}
            service={service}
            onChange={onChange}
            onKilled={onKilled}
          />
          <ArtifactClose aria-label="关闭服务" onClick={onClose} />
        </ArtifactActions>
      </ArtifactHeader>
      {statusError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
        >
          <p className="min-w-0 truncate text-xs text-destructive">
            {statusError}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onChange}
          >
            重试
          </Button>
        </div>
      )}
      <ArtifactContent>
        <ServiceLog
          key={`${workspaceId}:${service.jobId}`}
          workspaceId={workspaceId}
          serviceId={service.jobId}
        />
      </ArtifactContent>
    </Artifact>
  )
}
