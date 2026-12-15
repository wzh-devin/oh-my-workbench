import { PLAN_STEP_STATUS, PLAN_TOOL_NAME } from "@workbench/agent-tools"
import type { PromptSection } from "./types.ts"

/** Executing an approved plan with step progress reporting; planning takes precedence. */
export const executePlanSection: PromptSection = {
  id: "execute-plan",
  when: (ctx) => !ctx.planMode && ctx.hasPlanProgressTool,
  render: () =>
    `<execute_plan_mode>
Execute the plan approved in the current request. Use the step numbers in the "Approved steps" data at the end of the request.
Before starting a step, use ${PLAN_TOOL_NAME.UPDATE_PLAN} to mark it ${PLAN_STEP_STATUS.IN_PROGRESS}. Mark it ${PLAN_STEP_STATUS.COMPLETED} after verifying the result, or ${PLAN_STEP_STATUS.FAILED} after an attempt establishes that it cannot be completed.
Report multiple step numbers together when the same operation covers them and they share the same status. Do not mark steps complete in advance. If work outside the approved scope is needed, explain why and obtain confirmation first.
</execute_plan_mode>`,
}
