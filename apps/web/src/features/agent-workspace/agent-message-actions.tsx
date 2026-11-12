import {
  CopyIcon,
  RotateCcwIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react"
import { toast } from "sonner"
import { MessageAction, MessageActions } from "@/components/ai-elements/message"
import { useAgentWorkspace } from "./agent-provider"
import type { AgentMessage } from "./agent-state"

/** 普通回复与工具回复共用反馈与复制，不提交外部反馈。 */
export function AgentMessageActions({
  message,
  text,
  onRetry,
}: {
  message: AgentMessage
  text: string
  onRetry?: () => void
}) {
  const { active, activeRun, dispatch } = useAgentWorkspace()
  if (!active) return null
  const vote = (value: "like" | "dislike") =>
    dispatch({
      type: "feedback",
      id: active.id,
      messageId: message.id,
      value: message.feedback === value ? undefined : value,
    })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("已复制回复")
    } catch {
      toast.error("复制失败，请重试")
    }
  }
  return (
    <MessageActions
      role="group"
      aria-label="回复操作"
      className="text-muted-foreground"
    >
      <MessageAction
        label="复制回复"
        tooltip="复制回复"
        onClick={() => void copy()}
      >
        <CopyIcon aria-hidden="true" />
      </MessageAction>
      <MessageAction
        label="点赞"
        tooltip={message.feedback === "like" ? "取消点赞" : "点赞"}
        aria-pressed={message.feedback === "like"}
        onClick={() => vote("like")}
      >
        <ThumbsUpIcon
          aria-hidden="true"
          fill={message.feedback === "like" ? "currentColor" : "none"}
        />
      </MessageAction>
      <MessageAction
        label="点踩"
        tooltip={message.feedback === "dislike" ? "取消点踩" : "点踩"}
        aria-pressed={message.feedback === "dislike"}
        onClick={() => vote("dislike")}
      >
        <ThumbsDownIcon
          aria-hidden="true"
          fill={message.feedback === "dislike" ? "currentColor" : "none"}
        />
      </MessageAction>
      {onRetry && !message.snapshot && (
        <MessageAction
          label="重新执行"
          tooltip="重新执行"
          disabled={Boolean(activeRun)}
          onClick={onRetry}
        >
          <RotateCcwIcon aria-hidden="true" />
        </MessageAction>
      )}
    </MessageActions>
  )
}
