import { useId, useState, type ReactNode } from "react"
import { AlertCircleIcon, CheckIcon, ChevronDownIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { ArcTextShimmer } from "@/components/arc/text-shimmer/text-shimmer"
import styles from "./agent-plan.module.css"

export type AgentPlanStep = {
  title: string
  status: "pending" | "in_progress" | "completed" | "failed" | "unreported"
  toolActivity?: ReactNode
}

/**
 * Arc AgentPlan 卡片：默认折叠为单行进度条，展开后展示目标、进度线与步骤列表，
 * 执行中步骤自动展示子活动，已完成步骤按需点击展开历史子活动。
 */
export function AgentPlan({
  steps,
  goal,
  footerActivity,
  collapsedSummary,
}: {
  steps: readonly AgentPlanStep[]
  goal?: string
  footerActivity?: ReactNode
  collapsedSummary?: string
}) {
  const reduced = Boolean(useReducedMotion())
  const [collapsed, setCollapsed] = useState(true)
  const [expandedDoneIds, setExpandedDoneIds] = useState<
    Record<string, boolean>
  >({})
  const listId = useId()
  const doneCount = steps.filter((step) => step.status === "completed").length
  const activeStep = steps.find(
    (step) => step.status === "in_progress" || step.status === "failed"
  )
  const reported = steps.some((step) => step.status !== "unreported")
  const allDone = reported && doneCount === steps.length
  const hasFailed = activeStep?.status === "failed"
  const summary = activeStep?.title ?? collapsedSummary ?? goal
  const shimmerSummary =
    activeStep?.status === "in_progress" ||
    (!activeStep && Boolean(collapsedSummary))

  if (!steps.length) return null

  return (
    <section
      className={styles.card}
      aria-label={goal ? `执行计划：${goal}` : "执行计划"}
    >
      <div
        className={
          collapsed
            ? `${styles.header} ${styles.headerCollapsed}`
            : styles.header
        }
      >
        <div className={styles.headerMeta}>
          <button
            type="button"
            className={styles.headerToggle}
            aria-expanded={!collapsed}
            aria-controls={collapsed ? undefined : listId}
            onClick={() => setCollapsed((value) => !value)}
          >
            {hasFailed ? (
              <AlertCircleIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-destructive"
              />
            ) : allDone ? (
              <CheckIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            ) : (
              <span className={styles.ringActive} aria-hidden="true" />
            )}
            <span className="shrink-0 font-medium text-foreground">
              {hasFailed ? "执行异常" : allDone ? "已完成" : "执行中"}
            </span>
            <span className={styles.headerCount}>
              {reported ? `${doneCount}/${steps.length}` : `${steps.length} 步`}
            </span>
            {collapsed && summary && (
              <span className="min-w-0 flex-1 truncate">
                ·{" "}
                {shimmerSummary ? (
                  <ArcTextShimmer>{summary}</ArcTextShimmer>
                ) : (
                  summary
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
        {!collapsed && goal && <h2 className={styles.goal}>{goal}</h2>}
      </div>

      {reported && (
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
            animate={{ scaleX: doneCount / steps.length }}
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
          />
        </div>
      )}

      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            key="plan-content"
            id={listId}
            className={styles.content}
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
          >
            <ScrollArea className="scroll-fade-y min-h-0 [&>[data-slot=scroll-area-viewport]]:max-h-64">
              <div className={styles.body}>
                <ol className={styles.list} role="list" aria-label="计划步骤">
                  {steps.map((step, index) => {
                    const stepKey = `${index}-${step.title}`
                    const done = step.status === "completed"
                    const failed = step.status === "failed"
                    const running = step.status === "in_progress"
                    const showActivity =
                      Boolean(step.toolActivity) &&
                      (running || failed || Boolean(expandedDoneIds[stepKey]))
                    const label = {
                      pending: "待执行",
                      in_progress: "执行中",
                      completed: "已完成",
                      failed: "失败",
                      unreported: "未记录",
                    }[step.status]

                    return (
                      <motion.li
                        key={stepKey}
                        layout={reduced ? false : "position"}
                        className={styles.stepItem}
                      >
                        <div className={styles.stepGrid}>
                          <div className={styles.leadCell} aria-hidden="true">
                            {done ? (
                              <span className={styles.doneDisc}>
                                <CheckIcon className="size-3" />
                              </span>
                            ) : failed ? (
                              <span className={styles.errorDisc}>
                                <AlertCircleIcon className="size-3" />
                              </span>
                            ) : (
                              <span
                                className={
                                  running
                                    ? styles.ringActive
                                    : styles.ringPending
                                }
                              />
                            )}
                          </div>
                          <div className={styles.stepMain}>
                            {done && step.toolActivity ? (
                              <button
                                type="button"
                                className={`${styles.stepTitle} ${styles.stepTitleDone} cursor-pointer text-left hover:text-foreground`}
                                aria-expanded={Boolean(
                                  expandedDoneIds[stepKey]
                                )}
                                onClick={() =>
                                  setExpandedDoneIds((prev) => ({
                                    ...prev,
                                    [stepKey]: !prev[stepKey],
                                  }))
                                }
                              >
                                {step.title}
                              </button>
                            ) : (
                              <span
                                className={
                                  done
                                    ? `${styles.stepTitle} ${styles.stepTitleDone}`
                                    : styles.stepTitle
                                }
                              >
                                {running ? (
                                  <ArcTextShimmer>{step.title}</ArcTextShimmer>
                                ) : (
                                  step.title
                                )}
                              </span>
                            )}
                            <AnimatePresence initial={false}>
                              {showActivity && (
                                <motion.div
                                  key={`sub-${stepKey}`}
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
                                  {step.toolActivity}
                                </motion.div>
                              )}
                            </AnimatePresence>
                            {failed && (
                              <div role="alert" className={styles.errorBox}>
                                此步骤执行失败
                              </div>
                            )}
                          </div>
                          <div className={styles.trailCell}>
                            <span className="sr-only">{label}</span>
                          </div>
                        </div>
                      </motion.li>
                    )
                  })}
                </ol>
              </div>
            </ScrollArea>

            {(footerActivity || allDone) && (
              <div className={styles.footer}>
                <div className={styles.footerSummary}>
                  {footerActivity ?? `已完成全部 ${steps.length} 个步骤。`}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
