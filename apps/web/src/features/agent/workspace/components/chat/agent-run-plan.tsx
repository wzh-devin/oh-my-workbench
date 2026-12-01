import { useState } from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ListChecksIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import type { ToolPart } from "@/components/ai-elements/tool"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import styles from "../../styles/agent-chat.module.css"

export type AgentRunStepState = ToolPart["state"]

/** 轻量无框执行计划：默认折叠为单行计数，按需点击在轨道内展开，不占用正文空间。 */
export function AgentRunPlan({
  steps,
  states,
}: {
  steps: readonly string[]
  states: AgentRunStepState[]
}) {
  const reduced = Boolean(useReducedMotion())
  const [open, setOpen] = useState(false)
  const completedCount = states.filter(
    (state) => state === "output-available"
  ).length

  if (!steps.length) return null

  return (
    <div className={styles.planWrap}>
      <button
        type="button"
        className={styles.inlineTrigger}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ListChecksIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span>执行计划</span>
        <span className={styles.statusDuration}>
          {completedCount}/{steps.length}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={styles.chevron}
          data-open={open ? "true" : undefined}
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="plan-steps"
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
            <ol className={styles.planList}>
              {steps.map((step, index) => {
                const state = states[index]
                const isDone = state === "output-available"
                const isActive = state === "input-available"
                const isError = state === "output-error"
                return (
                  <li key={`${index}-${step}`} className={styles.planStep}>
                    {isDone ? (
                      <CheckIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    ) : isActive ? (
                      <span className={styles.liveRing} aria-hidden="true" />
                    ) : isError ? (
                      <AlertCircleIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-destructive"
                      />
                    ) : (
                      <span className={styles.stepNum} aria-hidden="true">
                        {index + 1}
                      </span>
                    )}
                    <span
                      className={
                        isDone
                          ? "text-muted-foreground"
                          : isError
                            ? "text-destructive"
                            : "text-foreground"
                      }
                    >
                      {step}
                    </span>
                  </li>
                )
              })}
            </ol>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
