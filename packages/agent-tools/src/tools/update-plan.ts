import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import {
  PLAN_STEP_STATUS,
  PLAN_TOOL_NAME,
  type PlanStepStatus,
} from "../enums.ts"

export type PlanStepUpdate = {
  step: number
  status: PlanStepStatus
}

export type PlanStepReporter = (update: PlanStepUpdate) => Promise<void> | void

const parameters = Type.Object({
  steps: Type.Array(Type.Integer({ minimum: 1 }), {
    minItems: 1,
    maxItems: 30,
  }),
  status: Type.Union([
    Type.Literal(PLAN_STEP_STATUS.IN_PROGRESS),
    Type.Literal(PLAN_STEP_STATUS.COMPLETED),
    Type.Literal(PLAN_STEP_STATUS.FAILED),
  ]),
})

/** 更新当前执行所关联的已批准计划步骤状态，通过回调解耦具体事件流传输层。 */
export function updatePlan(
  steps: string[],
  onUpdate: PlanStepReporter
): AgentTool<typeof parameters> {
  const states = new Map<number, PlanStepStatus>()
  return {
    name: PLAN_TOOL_NAME.UPDATE_PLAN,
    label: "更新计划步骤",
    description:
      "Report progress using the approved step numbers in the current request. Mark a step complete only after verifying its result.",
    parameters,
    executionMode: "sequential",
    async execute(_toolCallId, input, signal) {
      if (
        input.steps.some(
          (step) => !Number.isInteger(step) || step < 1 || step > steps.length
        )
      ) {
        throw new Error("步骤序号不在已批准的计划内")
      }
      for (const step of new Set(input.steps)) {
        signal?.throwIfAborted()
        if (states.get(step) === input.status) continue
        await onUpdate({ step, status: input.status })
        states.set(step, input.status)
      }
      return {
        content: [{ type: "text", text: "已更新计划进度" }],
        details: {},
      }
    },
  }
}
