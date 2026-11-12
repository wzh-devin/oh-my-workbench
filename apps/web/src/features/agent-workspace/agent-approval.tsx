import { ShieldCheckIcon } from "lucide-react"
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
} from "@/components/ai-elements/confirmation"
import {
  Disclosure,
  DisclosureChevron,
  DisclosureContent,
  DisclosureTrigger,
} from "@/components/ai-elements/disclosure"
import { DEMO_CONTENT, getDemoTime } from "./agent-demo"
import { useAgentWorkspace } from "./agent-provider"

/** 操作留在输入区，消息只展示执行记录；仍使用同一个审批状态。 */
export function AgentApproval({ onResolve }: { onResolve: () => void }) {
  const { active, activeRun, dispatch } = useAgentWorkspace()
  const pending = active?.messages.find(
    (message) => !message.snapshot && message.demo?.phase === "approval"
  )
  const content = pending?.demo ? DEMO_CONTENT[pending.demo.scenario] : null
  const resolve = (event: "approve" | "reject") => {
    if (!active || !pending || activeRun) return
    dispatch({
      type: "demo",
      id: active.id,
      responseId: pending.id,
      event,
      now: getDemoTime(),
    })
    onResolve()
  }

  return (
    <Confirmation
      role="group"
      aria-label="待确认操作"
      aria-live="polite"
      className="w-full"
      state={pending ? "approval-requested" : "input-streaming"}
      approval={pending ? { id: pending.id } : undefined}
    >
      <ConfirmationRequest>
        {content && (
          <Disclosure className="w-full">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <DisclosureTrigger
                aria-label={`${content.approval} 查看操作详情`}
                className="flex-1"
              >
                <ShieldCheckIcon
                  className="size-4 shrink-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span className="truncate text-foreground">
                  {content.approval}
                </span>
                <DisclosureChevron />
              </DisclosureTrigger>
              <ConfirmationActions>
                <ConfirmationAction
                  variant="ghost"
                  size="sm"
                  disabled={Boolean(activeRun)}
                  onClick={() => resolve("reject")}
                >
                  取消
                </ConfirmationAction>
                <ConfirmationAction
                  size="sm"
                  disabled={Boolean(activeRun)}
                  onClick={() => resolve("approve")}
                >
                  {content.approveLabel}
                </ConfirmationAction>
              </ConfirmationActions>
            </div>
            <DisclosureContent>
              <ul className="flex list-disc flex-col gap-1 py-2 pl-6 text-sm text-muted-foreground">
                {content.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </DisclosureContent>
          </Disclosure>
        )}
      </ConfirmationRequest>
    </Confirmation>
  )
}
