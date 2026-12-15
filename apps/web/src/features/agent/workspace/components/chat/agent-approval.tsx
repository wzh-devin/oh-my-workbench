import { useState } from "react"
import { ChevronDownIcon, ShieldCheckIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Button } from "@/components/ui/button"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import type { AgentApprovalRequest } from "../../model/agent-state"
import styles from "../../styles/agent-chat.module.css"

/** Show the approval scope in a scrollable list while keeping both decisions visible. */
export function AgentApproval({
  pending,
  disabled = false,
  onApprove,
  onReject,
}: {
  pending: AgentApprovalRequest | null
  disabled?: boolean
  onApprove?: (id: string) => void
  onReject?: (id: string) => void
}) {
  const reduced = Boolean(useReducedMotion())
  const [expanded, setExpanded] = useState(false)

  return (
    <AnimatePresence initial={false}>
      {pending && (
        <motion.div
          key={pending.id}
          role="group"
          aria-label="待确认操作"
          aria-live="polite"
          className={`${styles.checkpointCard} flex min-h-0 flex-col`}
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={
            reduced
              ? { opacity: 0, transition: { duration: 0 } }
              : {
                  opacity: 0,
                  y: 4,
                  transition: { duration: motionTokens.duration.exit },
                }
          }
          transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
        >
          <div className={`${styles.checkpointHead} shrink-0`}>
            <button
              type="button"
              className={styles.checkpointTrigger}
              aria-expanded={expanded}
              aria-label={`${pending.title} 查看操作详情`}
              onClick={() => setExpanded((value) => !value)}
            >
              <span className={styles.checkpointDot} aria-hidden="true" />
              <ShieldCheckIcon
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="min-w-0 text-balance [overflow-wrap:anywhere]">
                {pending.title}
              </span>
              <ChevronDownIcon
                aria-hidden="true"
                className={styles.chevron}
                data-open={expanded ? "true" : undefined}
              />
            </button>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => onReject?.(pending.id)}
              >
                {pending.rejectLabel ?? "取消"}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={disabled}
                onClick={() => onApprove?.(pending.id)}
              >
                {pending.approveLabel ?? "批准执行"}
              </Button>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {expanded && pending.items.length > 0 && (
              <motion.div
                key="checkpoint-body"
                className="flex min-h-0 flex-col"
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
                transition={
                  reduced ? { duration: 0 } : motionTokens.spring.smooth
                }
                style={{ overflow: "hidden" }}
              >
                <ul
                  aria-label="操作清单"
                  tabIndex={0}
                  className={`${styles.checkpointBody} flex max-h-64 min-h-0 flex-col gap-1 overflow-y-auto text-sm`}
                >
                  {pending.items.map((item, index) => (
                    <li key={`${index}-${item}`} className="flex gap-2">
                      <span
                        aria-hidden="true"
                        className="text-muted-foreground"
                      >
                        •
                      </span>
                      <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">
                        {item}
                      </span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
