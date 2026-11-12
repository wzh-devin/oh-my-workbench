import { CheckIcon, RotateCcwIcon, WrenchIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Disclosure as Collapsible,
  DisclosureContent as CollapsibleContent,
  DisclosureTrigger as CollapsibleTrigger,
  DisclosureChevron,
} from "@/components/ai-elements/disclosure"
import { MessageResponse } from "@/components/ai-elements/message"
import { Plan, PlanContent, PlanTrigger } from "@/components/ai-elements/plan"
import type { ToolPart } from "@/components/ai-elements/tool"
import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationRejected,
} from "@/components/ai-elements/confirmation"
import {
  DEMO_CONTENT,
  formatDemoDuration,
  getDemoTime,
  isDemoRunning,
  type DemoEvent,
  type DemoPhase,
} from "./agent-demo"
import { useAgentWorkspace } from "./agent-provider"
import type { AgentMessage, AgentReference } from "./agent-state"
import { AgentMessageActions } from "./agent-message-actions"
import { AgentDocumentAttachment } from "./agent-document-attachment"
import { AgentDemoTool, getDemoToolActivity } from "./agent-demo-tool"

type ToolState = ToolPart["state"]
const TOOL_STATES: Record<DemoPhase, [ToolState, ToolState, ToolState]> = {
  planning: ["input-streaming", "input-streaming", "input-streaming"],
  reading: ["input-available", "input-streaming", "input-streaming"],
  reviewing: ["output-available", "input-available", "input-streaming"],
  approval: ["output-available", "output-available", "approval-requested"],
  writing: ["output-available", "output-available", "input-available"],
  complete: ["output-available", "output-available", "output-available"],
  failed: ["output-available", "output-error", "input-streaming"],
  stopped: ["output-denied", "input-streaming", "input-streaming"],
  rejected: ["output-available", "output-available", "output-denied"],
}

/** 轻量执行记录复用 AI Elements；交互仍只回到本地 reducer。 */
export function AgentDemoRun({
  message,
  onOpenDocument,
  onPreview,
}: {
  message: AgentMessage
  onOpenDocument: () => void
  onPreview: (reference: AgentReference) => void
}) {
  const { active, activeRun, dispatch } = useAgentWorkspace()
  if (!message.demo || !active) return null
  const { scenario } = message.demo
  const frozenRunning = message.snapshot && isDemoRunning(message.demo.phase)
  const phase = frozenRunning ? "stopped" : message.demo.phase
  const previousPhase = frozenRunning
    ? message.demo.phase
    : message.demo.previousPhase
  const content = DEMO_CONTENT[scenario]
  const states =
    phase === "stopped" && previousPhase
      ? TOOL_STATES[previousPhase].map((state, index) =>
          state === "input-available" ||
          state === "approval-requested" ||
          (previousPhase === "planning" && index === 0)
            ? ("output-denied" as const)
            : state
        )
      : TOOL_STATES[phase]
  const writeState = states[2]
  const event = (value: Exclude<DemoEvent, "advance">) =>
    dispatch({
      type: "demo",
      id: active.id,
      responseId: message.id,
      event: value,
      now: getDemoTime(),
    })
  const showResult =
    phase === "approval" ||
    phase === "writing" ||
    phase === "complete" ||
    phase === "rejected"
  const hasStarted =
    phase !== "planning" &&
    !(phase === "stopped" && previousPhase === "planning")
  const replies = content.replies.filter(
    (reply, index) =>
      index === 0 ||
      (hasStarted &&
        reply.tools.some((tool) => states[tool] !== "input-streaming"))
  )

  const activity = getDemoToolActivity(content.tools, states)

  const durationLabel =
    message.demo.elapsedMs !== undefined
      ? `用时 ${formatDemoDuration(message.demo.elapsedMs)}`
      : "本轮执行过程"

  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm leading-relaxed">
      <Collapsible defaultOpen>
        <div className="border-b pb-2">
          <CollapsibleTrigger
            aria-label={`本轮执行过程，${durationLabel}`}
            className="text-xs"
          >
            <span>{durationLabel}</span>
            <DisclosureChevron />
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent className="flex min-w-0 flex-col gap-3 pt-3">
          {replies.map((reply, replyIndex) => {
            const showTools =
              hasStarted &&
              reply.tools.some((tool) => states[tool] !== "input-streaming")
            const calls = (
              <div aria-label="工具调用" className="min-w-0">
                {reply.tools.map((index) => (
                  <AgentDemoTool
                    key={content.tools[index].name}
                    scenario={scenario}
                    index={index}
                    state={states[index]}
                    responseId={message.id}
                    onPreview={onPreview}
                  />
                ))}
              </div>
            )
            return (
              <div
                key={reply.tools.join("-")}
                className="flex min-w-0 animate-in flex-col gap-3 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
                data-agent-reply={replyIndex}
              >
                <MessageResponse mode="static">{reply.text}</MessageResponse>
                <div className="min-w-0">
                  {replyIndex === 0 && (
                    <Plan>
                      <PlanTrigger>处理计划</PlanTrigger>
                      <PlanContent>
                        <ol className="flex flex-col gap-2 text-muted-foreground">
                          {content.plan.map((step, index) => (
                            <li key={step} className="flex items-start gap-2">
                              {states[index] === "output-available" ? (
                                <CheckIcon
                                  className="mt-0.5 size-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <span className="w-4 shrink-0 text-xs leading-4 tabular-nums">
                                  {index + 1}
                                </span>
                              )}
                              <span>{step}</span>
                            </li>
                          ))}
                        </ol>
                      </PlanContent>
                    </Plan>
                  )}
                  {showTools &&
                    (reply.tools.length === 1 ? (
                      calls
                    ) : (
                      <Collapsible>
                        <CollapsibleTrigger
                          aria-label="执行记录"
                          className="text-xs hover:text-muted-foreground"
                        >
                          <WrenchIcon
                            className="mr-0.5 size-3.5 shrink-0"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 truncate">
                            {getDemoToolActivity(
                              reply.tools.map((index) => content.tools[index]),
                              reply.tools.map((index) => states[index])
                            )}
                          </span>
                          <DisclosureChevron />
                        </CollapsibleTrigger>
                        <CollapsibleContent className="min-w-0">
                          {calls}
                        </CollapsibleContent>
                      </Collapsible>
                    ))}
                </div>
              </div>
            )
          })}
        </CollapsibleContent>
      </Collapsible>
      <p role="status" className="sr-only">
        {activity}
      </p>
      <div
        role="group"
        aria-label="任务结果"
        className="flex min-w-0 flex-col gap-2 empty:hidden"
      >
        <Confirmation
          role="group"
          aria-label="操作确认"
          state={writeState}
          approval={
            phase === "complete" || phase === "rejected"
              ? {
                  id: message.id,
                  ...(phase === "complete"
                    ? { approved: true }
                    : phase === "rejected"
                      ? { approved: false }
                      : {}),
                }
              : undefined
          }
        >
          <ConfirmationAccepted>
            <MessageResponse mode="static">{content.result}</MessageResponse>
          </ConfirmationAccepted>
          <ConfirmationRejected>
            <p className="text-muted-foreground">已取消操作</p>
          </ConfirmationRejected>
        </Confirmation>
        {(phase === "failed" ||
          phase === "stopped" ||
          phase === "rejected") && (
          <div role="status" className="flex flex-wrap items-center gap-2">
            <p className="text-muted-foreground">
              {phase === "failed"
                ? "工具调用失败"
                : phase === "stopped"
                  ? "已停止"
                  : "可以调整要求后再继续"}
            </p>
            {!message.snapshot && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={Boolean(activeRun)}
                onClick={() => event("retry")}
              >
                <RotateCcwIcon aria-hidden="true" />
                重试
              </Button>
            )}
          </div>
        )}
        {showResult && active.document && (
          <ul
            className="flex min-w-0 list-disc flex-col gap-1 pl-5"
            aria-label="生成的文档"
          >
            <AgentDocumentAttachment
              document={active.document}
              onOpen={onOpenDocument}
            />
          </ul>
        )}
      </div>
      <AgentMessageActions
        message={message}
        text={
          phase === "complete"
            ? content.result
            : replies.map((reply) => reply.text).join("\n\n")
        }
        onRetry={phase === "complete" ? () => event("retry") : undefined}
      />
    </div>
  )
}
