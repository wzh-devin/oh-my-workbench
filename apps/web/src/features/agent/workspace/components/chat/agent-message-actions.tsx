import { useEffect, useState } from "react"
import { CheckIcon, CopyIcon, GitBranchIcon, RotateCcwIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { toast } from "sonner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  FeedbackActions,
  feedbackActionStyles,
  type FeedbackRating,
} from "@/components/arc/response-feedback/feedback-actions"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import type { AgentMessage } from "../../model/agent-state"
import type { ChatUsage } from "../../api/chat-api"
import { AgentMessageUsage } from "./agent-usage"

/** 用户消息与助手消息共用的轻量复制按钮。 */
export function AgentCopyButton({
  text,
  label = "复制消息",
}: {
  text: string
  label?: string
}) {
  const reduced = Boolean(useReducedMotion())
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      toast.error("复制失败，请重试")
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className={feedbackActionStyles.iconButton}
            aria-label={copied ? "已复制" : label}
            onClick={() => void copy()}
          />
        }
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {copied ? (
            <motion.span
              key="check"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.72 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={
                reduced ? { duration: 0 } : motionTokens.spring.snappy
              }
            >
              <CheckIcon
                aria-hidden="true"
                className="size-[15px]"
                strokeWidth={1.75}
              />
            </motion.span>
          ) : (
            <motion.span
              key="copy"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={
                reduced ? { duration: 0 } : motionTokens.spring.snappy
              }
            >
              <CopyIcon
                aria-hidden="true"
                className="size-[15px]"
                strokeWidth={1.75}
              />
            </motion.span>
          )}
        </AnimatePresence>
      </TooltipTrigger>
      <TooltipContent side="bottom">{copied ? "已复制" : label}</TooltipContent>
    </Tooltip>
  )
}

/** 接入官方 Arc Pro FeedbackActions：整合复制、创建分支、重试与原地展开式反馈面板。 */
export function AgentMessageActions({
  message,
  text,
  onRetry,
  usage,
  allowBranch = false,
}: {
  message: AgentMessage
  text: string
  onRetry?: () => void
  /** 本次回复的用量；存在时在评价按钮之后提供用量入口。 */
  usage?: ChatUsage
  allowBranch?: boolean
}) {
  const { active, activeRun, dispatch, branchFromMessage } = useAgentWorkspace()
  const [localRating, setLocalRating] = useState<FeedbackRating | null>(null)

  if (!active) return null

  const rating: FeedbackRating | null = active.saved
    ? localRating
    : message.feedback === "like"
      ? "up"
      : message.feedback === "dislike"
        ? "down"
        : null

  const handleRatingChange = (next: FeedbackRating | null) => {
    if (active.saved) {
      setLocalRating(next)
      return
    }
    dispatch({
      type: "feedback",
      id: active.id,
      messageId: message.id,
      value: next === "up" ? "like" : next === "down" ? "dislike" : undefined,
    })
  }

  const leading = (
    <>
      <AgentCopyButton text={text} label="复制回复" />

      {onRetry && !message.snapshot && (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className={feedbackActionStyles.iconButton}
                aria-label="重新执行"
                disabled={Boolean(activeRun)}
                onClick={onRetry}
              />
            }
          >
            <RotateCcwIcon
              aria-hidden="true"
              className="size-[15px]"
              strokeWidth={1.75}
            />
          </TooltipTrigger>
          <TooltipContent side="bottom">重新执行</TooltipContent>
        </Tooltip>
      )}

      {allowBranch && !active.saved && (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className={feedbackActionStyles.iconButton}
                aria-label="从此回复创建分支"
                onClick={() => branchFromMessage(message.id)}
              />
            }
          >
            <GitBranchIcon
              aria-hidden="true"
              className="size-[15px]"
              strokeWidth={1.75}
            />
          </TooltipTrigger>
          <TooltipContent side="bottom">创建分支会话</TooltipContent>
        </Tooltip>
      )}
    </>
  )

  return (
    <FeedbackActions
      rating={rating}
      onRatingChange={handleRatingChange}
      leading={leading}
      afterRating={
        usage ? (
          <AgentMessageUsage messageId={message.id} usage={usage} />
        ) : undefined
      }
    />
  )
}
