import { useLayoutEffect, useRef, useState } from "react"
import { ArrowDownIcon, CopyIcon, TerminalIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date-time"
import { buildPhaseLabel } from "../model/format"
import { BUILD_PHASE, type ContainerBuild } from "../model/types"

type LogLine = {
  at: string
  message: string
  heading?: boolean
  result?: boolean
}

/** Preserve transition times for older jobs and attach the outcome to the last attempted operation. */
function buildLines(job: ContainerBuild, selected?: ContainerBuild["phase"]) {
  const lines: LogLine[] = []
  const stages = job.steps.filter(
    (step) => !job.finishedAt || step.phase !== job.phase
  )
  for (const step of stages) {
    if (selected && selected !== step.phase) continue
    lines.push({
      at: step.at,
      message: buildPhaseLabel(job, step.phase),
      heading: true,
    })
    if (step.omitted)
      lines.push({ at: step.at, message: `已省略前 ${step.omitted} 条日志` })
    if (step.logs) lines.push(...step.logs)
  }
  if (job.finishedAt && (!selected || selected === stages.at(-1)?.phase))
    lines.push({
      at: job.finishedAt,
      message: job.message || buildPhaseLabel(job),
      result: true,
    })
  return lines
}

/** Keep following new events until the reader scrolls away, without moving the page or stealing focus. */
export function BuildConsole({
  job,
  selected,
  open,
  onOpenChange,
  onReset,
  onDismiss,
}: {
  job: ContainerBuild
  selected?: ContainerBuild["phase"]
  open: boolean
  onOpenChange: (value: boolean) => void
  onReset: () => void
  onDismiss?: () => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [following, setFollowing] = useState(true)
  const lines = buildLines(job, selected)
  const last = lines.at(-1)
  const hiddenFailure =
    job.phase === BUILD_PHASE.FAILED && (!open || !following || !last?.result)
  useLayoutEffect(() => {
    const el = viewport.current
    if (el && open && following) el.scrollTop = el.scrollHeight
  }, [following, open, last?.at, last?.message, selected])

  /** Copy the same filtered, credential-free text shown in the viewport. */
  async function copyLogs() {
    try {
      await navigator.clipboard.writeText(
        lines
          .map(
            (line) => `${formatDateTime(line.at).slice(-8)}  ${line.message}`
          )
          .join("\n")
      )
      toast.success("已复制构建日志")
    } catch {
      toast.error("复制失败，请选择日志文本手动复制")
    }
  }

  return (
    <>
      {hiddenFailure && (
        <p
          role="alert"
          className="text-sm wrap-anywhere text-destructive-foreground dark:text-destructive"
        >
          {job.message}
        </p>
      )}
      <Accordion
        value={open ? ["console"] : []}
        onValueChange={(values) => {
          if (values.length) setFollowing(true)
          onOpenChange(values.length > 0)
        }}
        className="min-w-0 rounded-lg border bg-background"
      >
        <AccordionItem value="console">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 px-3">
            <AccordionTrigger className="items-center gap-2 text-xs">
              <TerminalIcon aria-hidden className="size-4" />
              构建日志
            </AccordionTrigger>
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {selected && (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  aria-label="显示全部阶段"
                  onClick={onReset}
                >
                  {buildPhaseLabel(job, selected)}
                  <XIcon aria-hidden />
                </Button>
              )}
              {open && !following && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setFollowing(true)}
                >
                  <ArrowDownIcon aria-hidden />
                  回到底部
                </Button>
              )}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="复制构建日志"
                title="复制构建日志"
                onClick={() => void copyLogs()}
              >
                <CopyIcon aria-hidden />
              </Button>
              {onDismiss && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="关闭构建进度"
                  title="关闭构建进度"
                  onClick={onDismiss}
                >
                  <XIcon aria-hidden />
                </Button>
              )}
            </div>
          </div>
          <AccordionContent
            render={
              <div className="[--radix-accordion-content-height:var(--accordion-panel-height)] motion-reduce:animate-none!" />
            }
          >
            <div className="box-content flex h-40 min-h-0 flex-col border-t pt-2">
              <div
                ref={viewport}
                role="log"
                aria-label="构建输出"
                aria-live={job.finishedAt ? "off" : "polite"}
                tabIndex={0}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onScroll={({ currentTarget: el }) =>
                  setFollowing(
                    el.scrollHeight - el.clientHeight - el.scrollTop < 8
                  )
                }
              >
                {lines.map((line, i) => (
                  <div
                    key={line.at + "-" + i}
                    className={cn(
                      "flex items-baseline gap-3 px-3",
                      line.heading && "font-semibold",
                      line === last &&
                        !job.finishedAt &&
                        (!selected || job.phase === selected) &&
                        "bg-info/5 font-medium text-info-foreground dark:text-foreground",
                      line.result && "font-semibold",
                      line.result &&
                        job.phase === BUILD_PHASE.FAILED &&
                        "text-destructive-foreground dark:text-destructive",
                      line.result &&
                        job.phase === BUILD_PHASE.LIVE &&
                        "text-success-foreground dark:text-success"
                    )}
                  >
                    <time
                      dateTime={line.at}
                      title={formatDateTime(line.at)}
                      className="shrink-0 font-normal text-muted-foreground"
                    >
                      {formatDateTime(line.at).slice(-8)}
                    </time>
                    <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
                      {line.heading && <span aria-hidden>› </span>}
                      {line.message}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </>
  )
}
