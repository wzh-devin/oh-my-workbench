import { useState, type FormEvent, type KeyboardEvent } from "react"
import { ArrowUpIcon, CheckIcon, ListChecksIcon } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { Button } from "@/components/ui/button"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { AgentComposerTray } from "../composer/agent-composer-bar"
import styles from "../../styles/agent-composer.module.css"

/**
 * 与 Arc 输入卡完全同源的计划确认态：单层无嵌套边框，
 * 空输入时点击「确认执行」立即开始；键入修改意见后主按钮切换为「发送调整」。
 */
export function AgentPlanConfirm({
  disabled,
  onImplement,
  onRevise,
  onSkip,
}: {
  disabled?: boolean
  onImplement: () => void
  onRevise: (feedback: string) => Promise<boolean>
  onSkip: () => void
}) {
  const reduced = Boolean(useReducedMotion())
  const [feedback, setFeedback] = useState("")
  const hasFeedback = Boolean(feedback.trim())

  const submitRevision = async () => {
    const trimmed = feedback.trim()
    if (!trimmed || disabled) return
    if (await onRevise(trimmed)) setFeedback("")
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (hasFeedback) void submitRevision()
    else if (!disabled) onImplement()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      if (hasFeedback) void submitRevision()
    }
  }

  return (
    <motion.form
      role="group"
      aria-label="计划执行确认"
      onSubmit={handleSubmit}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={
        reduced
          ? { opacity: 0, transition: { duration: 0 } }
          : {
              opacity: 0,
              y: 2,
              transition: { duration: motionTokens.duration.exit },
            }
      }
      transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
      className={styles.shell}
    >
      <div className={styles.card}>
        <textarea
          rows={2}
          value={feedback}
          disabled={disabled}
          maxLength={2000}
          aria-label="输入计划调整意见"
          placeholder="对计划有修改？直接在此输入调整意见，或点击右下角确认执行…"
          onChange={(event) => setFeedback(event.target.value)}
          onKeyDown={handleKeyDown}
          className={styles.textarea}
        />

        <div className={styles.toolbar}>
          <div className="inline-flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <ListChecksIcon aria-hidden="true" className="size-3.5" />
            <span>计划已生成，等待确认</span>
          </div>

          <div className={styles.toolGroup}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={onSkip}
            >
              返回聊天
            </Button>
            {hasFeedback ? (
              <Button type="submit" size="sm" disabled={disabled}>
                <ArrowUpIcon aria-hidden="true" className="size-3.5" />
                发送调整
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={disabled}
                onClick={onImplement}
              >
                <CheckIcon aria-hidden="true" className="size-3.5" />
                确认执行
              </Button>
            )}
          </div>
        </div>
      </div>

      <AgentComposerTray />
    </motion.form>
  )
}
