import { useEffect, useState } from "react"
import {
  CircleCheckIcon,
  CircleIcon,
  CirclePauseIcon,
  CircleXIcon,
} from "lucide-react"
import { cn } from "cn"
import { Spinner } from "@/components/ui/spinner"
import { formatDateTime } from "@/lib/format-date-time"
import { subAppsApi } from "../api/subapps-api"
import { buildPhaseLabel, STEP_LABEL } from "../model/format"
import {
  BUILD_PHASE,
  DEPLOYMENT_STATUS,
  ROLLOUT_PHASE,
  type ContainerBuild,
  type Deployment,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { BuildConsole } from "./build-console"
import { RegionError } from "./region-error"

type Stage = { label: string; at?: string }

/** Show completed checkpoints, the current operation and the remaining path without estimating time to completion. */
function Pipeline({
  steps,
  done,
  failed = false,
  paused = false,
  end,
  selected,
  onSelect,
}: {
  steps: Stage[]
  done: number
  failed?: boolean
  paused?: boolean
  end?: string
  selected?: number
  onSelect?: (index: number) => void
}) {
  const [now, setNow] = useState(() => new Date().getTime())
  const timed = !end && !!steps[done]?.at
  useEffect(() => {
    if (!timed) return
    const timer = window.setInterval(() => setNow(new Date().getTime()), 1000)
    return () => window.clearInterval(timer)
  }, [timed])
  return (
    <div className="@container/pipeline grid min-w-0 gap-3">
      <div className={onSelect ? "sr-only" : "flex items-center gap-3"}>
        <div
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="已完成步骤"
          aria-valuenow={done}
          aria-valuemin={0}
          aria-valuemax={steps.length}
        >
          <div
            className="h-full origin-left rounded-full bg-success transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{ transform: `scaleX(${done / steps.length})` }}
          />
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {done} / {steps.length} 完成
        </span>
      </div>
      <ol
        className={cn(
          "grid @xl/pipeline:auto-cols-fr @xl/pipeline:grid-flow-col",
          onSelect
            ? "gap-2 @xs/pipeline:grid-cols-2 @xl/pipeline:grid-cols-none"
            : "gap-3"
        )}
      >
        {steps.map(({ label, at }, index) => {
          const completed = index < done
          const current = index === done
          const Icon = completed
            ? CircleCheckIcon
            : !current
              ? CircleIcon
              : failed
                ? CircleXIcon
                : paused
                  ? CirclePauseIcon
                  : Spinner
          const state = completed
            ? "已完成"
            : !current
              ? "未开始"
              : failed
                ? "失败"
                : paused
                  ? "待确认"
                  : "进行中"
          const tone = completed
            ? "text-success"
            : !current
              ? "text-muted-foreground"
              : failed
                ? "text-destructive"
                : paused
                  ? "text-warning"
                  : "text-info"
          const until = steps[index + 1]?.at ?? end
          const finish = until ? Date.parse(until) : now
          const seconds =
            at && finish
              ? Math.max(0, Math.floor((finish - Date.parse(at)) / 1000))
              : undefined
          return (
            <li
              key={label}
              className={cn(
                "relative flex min-w-0 items-start gap-2 text-xs",
                onSelect && "flex-wrap gap-y-1",
                selected === index && "rounded-md bg-muted"
              )}
              aria-current={current ? "step" : undefined}
            >
              {onSelect && (
                <div
                  aria-hidden
                  className={cn(
                    "mb-1 h-1 w-full rounded-full",
                    completed || current ? ["bg-current", tone] : "bg-muted"
                  )}
                />
              )}
              <Icon
                aria-hidden
                className={cn(
                  "size-4 shrink-0 motion-reduce:animate-none",
                  tone
                )}
              />
              <div
                className={cn(
                  "flex min-w-0 flex-1 flex-wrap justify-between gap-1 @xl/pipeline:flex-col",
                  onSelect && "@xs/pipeline:flex-col"
                )}
              >
                {onSelect && at ? (
                  <button
                    type="button"
                    aria-pressed={selected === index}
                    aria-label={`${label}，${state}，查看日志`}
                    title={
                      selected === index ? "显示全部阶段" : `查看${label}日志`
                    }
                    className={cn(
                      "cursor-pointer text-start font-medium outline-none after:absolute after:inset-0 after:rounded-md after:transition-colors hover:after:bg-foreground/5 focus-visible:after:ring-2 focus-visible:after:ring-ring",
                      current &&
                        (failed
                          ? "text-destructive-foreground dark:text-destructive"
                          : paused
                            ? "text-warning-foreground dark:text-warning"
                            : "text-info-foreground dark:text-foreground")
                    )}
                    onClick={() => onSelect(index)}
                  >
                    {label}
                  </button>
                ) : (
                  <span
                    className={
                      current || completed
                        ? "font-medium"
                        : "text-muted-foreground"
                    }
                  >
                    {label}
                    {!onSelect && <span className="sr-only">，{state}</span>}
                  </span>
                )}
                {onSelect && !at && (
                  <span className="text-muted-foreground">{state}</span>
                )}
                {at && (
                  <time
                    dateTime={at}
                    title={formatDateTime(at)}
                    className="text-muted-foreground tabular-nums"
                  >
                    {onSelect ? state : formatDateTime(at).slice(-8)}
                    {seconds !== undefined &&
                      (seconds === 0 ? " · <1 秒" : ` · ${seconds} 秒`)}
                  </time>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** Derive the failed operation from the saved transitions, including interrupted jobs without a final log entry. */
export function BuildPipeline({
  job,
  onDismiss,
}: {
  job: ContainerBuild
  onDismiss?: () => void
}) {
  const [selected, setSelected] = useState<number>()
  const [open, setOpen] = useState(true)
  const phases: ContainerBuild["phase"][] = [
    BUILD_PHASE.RESOLVING,
    BUILD_PHASE.BUILDING,
    BUILD_PHASE.REGISTERING,
  ]
  const review = job.phase === BUILD_PHASE.REVIEW
  // A matching artifact or a build-only request ends at registration. Review never implies a successful rollout.
  if (job.publish && job.phase !== BUILD_PHASE.UNCHANGED)
    phases.push(BUILD_PHASE.DEPLOYING)
  const steps = phases.map((phase) => ({
    label:
      phase === BUILD_PHASE.DEPLOYING && review
        ? "确认配置"
        : buildPhaseLabel(job, phase),
    at: job.steps.find((step) => step.phase === phase)?.at,
  }))
  const failed = job.phase === BUILD_PHASE.FAILED
  const done = failed
    ? steps.reduce((last, step, index) => (step.at ? index : last), 0)
    : review
      ? phases.length - 1
      : job.finishedAt
        ? phases.length
        : phases.indexOf(job.phase)
  return (
    <div className="grid min-w-0 gap-3">
      <Pipeline
        steps={steps}
        done={done}
        failed={failed}
        paused={review}
        end={job.finishedAt}
        selected={selected}
        onSelect={(index) => {
          setSelected(open && index === selected ? undefined : index)
          setOpen(true)
        }}
      />
      <BuildConsole
        key={selected ?? "all"}
        job={job}
        open={open}
        onOpenChange={setOpen}
        selected={selected === undefined ? undefined : phases[selected]}
        onReset={() => setSelected(undefined)}
        onDismiss={onDismiss}
      />
    </div>
  )
}

/** Render the actual rollout checkpoint while the deployment record still has no completed steps. */
export function RolloutPipeline({ deployment }: { deployment?: Deployment }) {
  const phases = [ROLLOUT_PHASE.PREPARE, ROLLOUT_PHASE.SWITCH]
  const steps = [
    { label: "提交部署" },
    ...phases.map((phase) => ({ label: STEP_LABEL[phase] })),
  ]
  const done = !deployment
    ? 0
    : deployment.status === DEPLOYMENT_STATUS.LIVE ||
        deployment.status === DEPLOYMENT_STATUS.SUPERSEDED
      ? steps.length
      : deployment.phase === ROLLOUT_PHASE.SWITCH
        ? 2
        : 1
  return (
    <Pipeline
      steps={steps}
      done={done}
      failed={deployment?.status === DEPLOYMENT_STATUS.FAILED}
    />
  )
}

/** Watch the submitted config while the synchronous publish request runs. Polling never resubmits a write. */
export function PublishingProgress({
  appId,
  config,
  release,
  previous,
}: {
  appId: string
  config: number
  release: string
  previous: number
}) {
  const { data, loading, error, reload } = useResource(
    (signal) => subAppsApi.deployments(appId, signal),
    [appId, config, release]
  )
  const record = data?.find(
    (row) =>
      row.number > previous &&
      row.releaseVersion === release &&
      row.configNumber === config
  )
  useEffect(() => {
    if (
      loading ||
      error ||
      (record && record.status !== DEPLOYMENT_STATUS.RUNNING)
    )
      return
    const timer = window.setTimeout(() => void reload(), 1000)
    return () => window.clearTimeout(timer)
  }, [loading, error, record, reload])
  return (
    <div role="status" className="grid min-w-0 gap-3">
      <span className="text-sm font-medium">发布 {release}</span>
      <RolloutPipeline deployment={record} />
      {error && <RegionError message={error} onRetry={() => void reload()} />}
    </div>
  )
}
