import { useEffect, useRef, useState } from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  FilePenIcon,
  FileSearchIcon,
  FlaskConicalIcon,
  ListChecksIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SkipForwardIcon,
  SparklesIcon,
  TerminalIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Button } from "@/components/ui/button"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { ArcTextShimmer } from "@/components/arc/text-shimmer/text-shimmer"
import styles from "./agent-plan.module.css"

export type AgentPlanStatus = "draft" | "running" | "paused" | "done"
export type AgentPlanStepState =
  | "pending"
  | "active"
  | "done"
  | "failed"
  | "skipped"

export interface AgentPlanStep {
  id: string
  title: string
  state?: AgentPlanStepState
  substeps?: string[]
  note?: string
  error?: string
  durationSec?: number
}

const DEFAULT_GOAL = "梳理本周待办与未读邮件，生成可执行日程方案"

const INITIAL_STEPS: AgentPlanStep[] = [
  {
    id: "plan-1",
    title: "检索收件箱未读邮件并提取跟进事项",
  },
  {
    id: "plan-2",
    title: "关联现有待办清单，合并重复条目与截止时间",
  },
  {
    id: "plan-3",
    title: "运行冲突检查，验证日程排期与依赖顺序",
  },
  {
    id: "plan-4",
    title: "生成结构化周计划文档并写入记事本",
  },
]

const ALT_STEPS: AgentPlanStep[] = [
  {
    id: "plan-alt-1",
    title: "按紧急度筛选近 3 天未读邮件与待办",
  },
  {
    id: "plan-alt-2",
    title: "拆解高优先级事项并对齐截止节点",
  },
  {
    id: "plan-alt-3",
    title: "输出精简版执行清单与待确认项",
  },
]

const SIMULATED_SUBSTEPS: Record<string, string[]> = {
  "plan-1": ["读取收件箱 · 12 封未读", "提取 5 项需要回复的跟进任务"],
  "plan-2": ["比对待办视图 · 合并 2 项重复条目", "更新截止时间与优先级"],
  "plan-3": ["校验排期依赖 · 发现 1 处时间冲突"],
  "plan-4": ["写入文档《本周执行计划.md》", "校验引用链接全部可达"],
}

function SubstepIcon({ text }: { text: string }) {
  if (text.startsWith("读取") || text.startsWith("检索"))
    return <FileSearchIcon aria-hidden="true" className="size-3 shrink-0" />
  if (text.startsWith("写入") || text.startsWith("更新"))
    return <FilePenIcon aria-hidden="true" className="size-3 shrink-0" />
  if (text.startsWith("校验") || text.startsWith("比对"))
    return <FlaskConicalIcon aria-hidden="true" className="size-3 shrink-0" />
  return <TerminalIcon aria-hidden="true" className="size-3 shrink-0" />
}

/**
 * Arc AgentPlan 卡片：默认最小化为单行进度条，展开后在草稿态提供「重新计划」与「确认执行」，
 * 执行中展示步骤进度、已完成自动折叠子活动、暂停及失败恢复。
 */
export function AgentPlan({
  goal = DEFAULT_GOAL,
  initialSteps = INITIAL_STEPS,
  autoStart = false,
  onComplete,
}: {
  goal?: string
  initialSteps?: AgentPlanStep[]
  autoStart?: boolean
  onComplete?: () => void
}) {
  const reduced = Boolean(useReducedMotion())
  const [status, setStatus] = useState<AgentPlanStatus>(
    autoStart ? "running" : "draft"
  )
  const [steps, setSteps] = useState<AgentPlanStep[]>(() =>
    autoStart
      ? initialSteps.map((step) => ({ ...step, state: "pending" }))
      : initialSteps
  )
  const [planVariant, setPlanVariant] = useState(0)
  const [collapsed, setCollapsed] = useState(true)
  const [expandedDoneIds, setExpandedDoneIds] = useState<
    Record<string, boolean>
  >({})
  const injectedRef = useRef(false)
  const failedOnceRef = useRef(false)
  const onCompleteRef = useRef(onComplete)
  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  // 全部步骤完成后短暂展示完成态，随后自动收起并通知外部清理进度条
  useEffect(() => {
    if (status !== "done") return
    const timer = window.setTimeout(() => {
      onCompleteRef.current?.()
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [status])

  const doneCount = steps.filter(
    (step) => step.state === "done" || step.state === "skipped"
  ).length
  const totalSeconds = steps.reduce(
    (sum, step) => sum + (step.durationSec ?? 0),
    0
  )
  const progress = steps.length > 0 ? doneCount / steps.length : 0

  useEffect(() => {
    if (status !== "running") return
    const activeIndex = steps.findIndex((step) => step.state === "active")
    const hasFailed = steps.some((step) => step.state === "failed")
    if (hasFailed) return

    if (activeIndex < 0) {
      const nextPending = steps.findIndex(
        (step) => !step.state || step.state === "pending"
      )
      if (nextPending < 0) {
        const timer = window.setTimeout(() => setStatus("done"), 300)
        return () => window.clearTimeout(timer)
      }
      const timer = window.setTimeout(() => {
        setSteps((prev) =>
          prev.map((step, idx) =>
            idx === nextPending
              ? {
                  ...step,
                  state: "active",
                  substeps: SIMULATED_SUBSTEPS[step.id]?.slice(0, 1) ?? [
                    "正在分析上下文…",
                  ],
                }
              : step
          )
        )
      }, 260)
      return () => window.clearTimeout(timer)
    }

    const current = steps[activeIndex]
    const allSubsteps = SIMULATED_SUBSTEPS[current.id] ?? [
      "正在分析上下文…",
      "已完成步骤校验",
    ]
    const shownSubsteps = current.substeps?.length ?? 0

    if (shownSubsteps < allSubsteps.length) {
      const timer = window.setTimeout(() => {
        setSteps((prev) =>
          prev.map((step, idx) =>
            idx === activeIndex
              ? {
                  ...step,
                  substeps: allSubsteps.slice(0, shownSubsteps + 1),
                }
              : step
          )
        )
      }, 850)
      return () => window.clearTimeout(timer)
    }

    if (current.id === "plan-3" && !failedOnceRef.current) {
      const timer = window.setTimeout(() => {
        failedOnceRef.current = true
        setSteps((prev) =>
          prev.map((step, idx) =>
            idx === activeIndex
              ? {
                  ...step,
                  state: "failed",
                  error: "检测到周四下午会议与评审排期冲突，需要重新校验或跳过。",
                }
              : step
          )
        )
      }, 900)
      return () => window.clearTimeout(timer)
    }

    const timer = window.setTimeout(() => {
      setSteps((prev) => {
        const next = prev.map((step, idx) =>
          idx === activeIndex
            ? {
                ...step,
                state: "done" as const,
                durationSec: (idx % 3) + 2,
              }
            : step
        )
        if (current.id === "plan-2" && !injectedRef.current) {
          injectedRef.current = true
          next.splice(activeIndex + 1, 0, {
            id: `agent-added-${crypto.randomUUID().slice(0, 6)}`,
            title: "补充检查邮件附件中的排期表格",
            state: "pending",
            note: "Agent 新增",
          })
        }
        return next
      })
    }, 900)
    return () => window.clearTimeout(timer)
  }, [status, steps])

  const replan = () => {
    injectedRef.current = false
    failedOnceRef.current = false
    setExpandedDoneIds({})
    const nextVariant = (planVariant + 1) % 2
    setPlanVariant(nextVariant)
    setSteps(nextVariant === 0 ? initialSteps : ALT_STEPS)
    setStatus("draft")
  }

  const approvePlan = () => {
    injectedRef.current = false
    failedOnceRef.current = false
    setExpandedDoneIds({})
    setSteps((prev) =>
      prev.map((step) => ({
        ...step,
        state: "pending",
        substeps: [],
        error: undefined,
        durationSec: undefined,
      }))
    )
    setStatus("running")
    setCollapsed(true)
  }

  const retryStep = (id: string) => {
    setSteps((prev) =>
      prev.map((step) =>
        step.id === id
          ? {
              ...step,
              state: "active",
              error: undefined,
              substeps: ["重新校验日程冲突…", "已自动错峰调整至周五上午"],
            }
          : step
      )
    )
    setStatus("running")
    setCollapsed(true)
  }

  const skipStep = (id: string) => {
    setSteps((prev) =>
      prev.map((step) =>
        step.id === id
          ? { ...step, state: "skipped", error: undefined }
          : step
      )
    )
    setStatus("running")
    setCollapsed(true)
  }

  const activeStep = steps.find(
    (step) => step.state === "active" || step.state === "failed"
  )

  return (
    <section className={styles.card} aria-label={`执行计划：${goal}`}>
      <div
        className={
          collapsed ? `${styles.header} ${styles.headerCollapsed}` : styles.header
        }
      >
        <div className={styles.headerMeta}>
          <button
            type="button"
            className={styles.headerToggle}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            {status === "running" && !activeStep?.error ? (
              <span className={styles.ringActive} aria-hidden="true" />
            ) : activeStep?.state === "failed" ? (
              <AlertCircleIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-destructive"
              />
            ) : status === "done" ? (
              <CheckIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            ) : (
              <ListChecksIcon aria-hidden="true" className="size-3.5 shrink-0" />
            )}
            <span className="shrink-0 font-medium text-foreground">
              {status === "draft"
                ? "Plan"
                : status === "paused"
                  ? "已暂停"
                  : status === "done"
                    ? "已完成"
                    : "执行中"}
            </span>
            <span className={styles.headerCount}>
              {status === "draft"
                ? `${steps.length} 步`
                : `${doneCount}/${steps.length}`}
            </span>
            {collapsed && (
              <span className="min-w-0 flex-1 truncate">
                ·{" "}
                {activeStep ? (
                  activeStep.state === "active" && status === "running" ? (
                    <ArcTextShimmer>{activeStep.title}</ArcTextShimmer>
                  ) : (
                    activeStep.title
                  )
                ) : (
                  goal
                )}
              </span>
            )}
            <ChevronDownIcon
              aria-hidden="true"
              className={`${styles.headerChevron} ml-auto`}
              data-open={!collapsed ? "true" : undefined}
            />
          </button>
        </div>
        {!collapsed && <h2 className={styles.goal}>{goal}</h2>}
      </div>

      {status !== "draft" && (
        <div
          className={styles.progressTrack}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={doneCount}
          aria-label={`已完成 ${doneCount} / ${steps.length} 步`}
        >
          <motion.div
            className={styles.progressFill}
            initial={false}
            animate={{ scaleX: progress }}
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
          />
        </div>
      )}

      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            key="plan-content"
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    height: 0,
                    transition: { duration: motionTokens.duration.exit },
                  }
            }
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            style={{ overflow: "hidden" }}
          >
            <div className={styles.body}>
              <ol className={styles.list}>
                <AnimatePresence initial={false}>
                  {steps.map((step, index) => {
                    const state = step.state ?? "pending"
                    const isActive = state === "active"
                    const isPausedHere = isActive && status === "paused"
                    return (
                      <motion.li
                        key={step.id}
                        layout={reduced ? false : "position"}
                        initial={
                          reduced ? { opacity: 0 } : { opacity: 0, y: 6 }
                        }
                        animate={{ opacity: 1, y: 0 }}
                        transition={
                          reduced ? { duration: 0 } : motionTokens.spring.smooth
                        }
                        className={styles.stepItem}
                        data-inserted={
                          step.note === "Agent 新增" && state !== "done"
                            ? "true"
                            : undefined
                        }
                      >
                        <div className={styles.stepGrid}>
                          <div className={styles.leadCell}>
                            {status === "draft" ? (
                              <span className="text-xs tabular-nums">
                                {index + 1}
                              </span>
                            ) : state === "done" ? (
                              <span
                                className={styles.doneDisc}
                                aria-label="已完成"
                              >
                                <CheckIcon
                                  aria-hidden="true"
                                  className="size-3"
                                />
                              </span>
                            ) : state === "failed" ? (
                              <span
                                className={styles.errorDisc}
                                aria-label="失败"
                              >
                                <AlertCircleIcon
                                  aria-hidden="true"
                                  className="size-3"
                                />
                              </span>
                            ) : state === "skipped" ? (
                              <span
                                className={styles.ringSkipped}
                                aria-label="已跳过"
                              />
                            ) : isPausedHere ? (
                              <PauseIcon
                                aria-label="已暂停"
                                className="size-3.5 text-foreground"
                              />
                            ) : isActive ? (
                              <span
                                className={styles.ringActive}
                                aria-label="执行中"
                              />
                            ) : (
                              <span
                                className={styles.ringPending}
                                aria-label="待执行"
                              />
                            )}
                          </div>

                          <div className={styles.stepMain}>
                            {state === "done" &&
                            step.substeps &&
                            step.substeps.length > 0 ? (
                              <button
                                type="button"
                                className={`${styles.stepTitle} ${styles.stepTitleDone} cursor-pointer text-left hover:text-foreground`}
                                aria-expanded={Boolean(
                                  expandedDoneIds[step.id]
                                )}
                                onClick={() =>
                                  setExpandedDoneIds((prev) => ({
                                    ...prev,
                                    [step.id]: !prev[step.id],
                                  }))
                                }
                              >
                                {step.title}
                              </button>
                            ) : (
                              <span
                                className={
                                  state === "done"
                                    ? `${styles.stepTitle} ${styles.stepTitleDone}`
                                    : state === "skipped"
                                      ? `${styles.stepTitle} ${styles.stepTitleSkipped}`
                                      : styles.stepTitle
                                }
                              >
                                {isActive && !isPausedHere ? (
                                  <ArcTextShimmer>{step.title}</ArcTextShimmer>
                                ) : (
                                  step.title
                                )}
                              </span>
                            )}

                            {step.note && state !== "done" && (
                              <span className={styles.stepNote}>
                                <SparklesIcon
                                  aria-hidden="true"
                                  className="size-3"
                                />
                                {step.note}
                              </span>
                            )}

                            <AnimatePresence initial={false}>
                              {step.substeps &&
                                step.substeps.length > 0 &&
                                (state === "active" ||
                                  state === "failed" ||
                                  Boolean(expandedDoneIds[step.id])) && (
                                  <motion.ul
                                    key={`sub-${step.id}`}
                                    className={styles.substeps}
                                    initial={
                                      reduced
                                        ? { opacity: 0 }
                                        : { opacity: 0, height: 0 }
                                    }
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={
                                      reduced
                                        ? {
                                            opacity: 0,
                                            transition: { duration: 0 },
                                          }
                                        : {
                                            opacity: 0,
                                            height: 0,
                                            transition: {
                                              duration:
                                                motionTokens.duration.exit,
                                            },
                                          }
                                    }
                                    transition={
                                      reduced
                                        ? { duration: 0 }
                                        : motionTokens.spring.smooth
                                    }
                                    style={{ overflow: "hidden" }}
                                  >
                                    {step.substeps.map((sub) => (
                                      <li key={sub} className={styles.substep}>
                                        <SubstepIcon text={sub} />
                                        <span>{sub}</span>
                                      </li>
                                    ))}
                                  </motion.ul>
                                )}
                            </AnimatePresence>

                            {state === "failed" && step.error && (
                              <div role="alert" className={styles.errorBox}>
                                <span className="text-destructive">
                                  {step.error}
                                </span>
                                <div className="flex items-center gap-1">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => skipStep(step.id)}
                                  >
                                    <SkipForwardIcon
                                      aria-hidden="true"
                                      className="size-3"
                                    />
                                    跳过
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="xs"
                                    onClick={() => retryStep(step.id)}
                                  >
                                    <RotateCcwIcon
                                      aria-hidden="true"
                                      className="size-3"
                                    />
                                    重试
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>

                          <div className={styles.trailCell}>
                            {state === "done" &&
                              step.durationSec !== undefined && (
                                <span>{step.durationSec}s</span>
                              )}
                            {state === "skipped" && <span>已跳过</span>}
                          </div>
                        </div>
                      </motion.li>
                    )
                  })}
                </AnimatePresence>
              </ol>
            </div>

            <div className={styles.footer}>
              {status === "draft" && (
                <div className={styles.footerActions}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={replan}
                  >
                    重新计划
                  </Button>
                  <Button type="button" size="sm" onClick={approvePlan}>
                    确认执行
                  </Button>
                </div>
              )}

              {(status === "running" || status === "paused") && (
                <div className={styles.footerActions}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setStatus((current) =>
                        current === "paused" ? "running" : "paused"
                      )
                    }
                  >
                    {status === "paused" ? (
                      <>
                        <PlayIcon aria-hidden="true" className="size-3.5" />
                        继续执行
                      </>
                    ) : (
                      <>
                        <PauseIcon aria-hidden="true" className="size-3.5" />
                        暂停
                      </>
                    )}
                  </Button>
                </div>
              )}

              {status === "done" && (
                <>
                  <span className={styles.footerSummary}>
                    已完成全部步骤，共耗时 {totalSeconds}s。
                  </span>
                  <div className={styles.footerActions}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={replan}
                    >
                      重新计划
                    </Button>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
