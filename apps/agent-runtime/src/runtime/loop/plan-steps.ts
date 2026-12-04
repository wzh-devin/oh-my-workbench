import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { RUN_EVENT_TYPE, type RunPayload } from "../types.ts"

export const PLAN_STEP_TOOL = "report_plan_step"

const parameters = Type.Object({
  steps: Type.Array(Type.Integer({ minimum: 1 }), {
    minItems: 1,
    maxItems: 30,
  }),
  status: Type.Union([
    Type.Literal("in_progress"),
    Type.Literal("completed"),
    Type.Literal("failed"),
  ]),
})

/** 汇报当前执行所关联的已批准步骤，不从文件或命令调用数量推断进度。 */
export function createPlanStepTool(
  steps: string[],
  emit: (payload: RunPayload) => Promise<void>
): AgentTool<typeof parameters> {
  const states = new Map<number, string>()
  return {
    name: PLAN_STEP_TOOL,
    label: "更新计划步骤",
    description: [
      "按计划中的序号汇报正在执行、已核实完成或失败的步骤。只在实际核实结果后标为完成。",
      ...steps.map((title, index) => `${index + 1}. ${title}`),
    ].join("\n"),
    parameters,
    executionMode: "sequential",
    async execute(_id, input, signal) {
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
        await emit({
          type: RUN_EVENT_TYPE.PLAN_STEP,
          step,
          status: input.status,
        })
        states.set(step, input.status)
      }
      return {
        content: [{ type: "text", text: "已更新计划进度" }],
        details: {},
      }
    },
  }
}
