import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { JOB_ACTION, WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { SandboxExecutor } from "../execution/sandbox-exec.ts"

const schema = Type.Object(
  {
    action: Type.Union([
      Type.Literal(JOB_ACTION.LIST),
      Type.Literal(JOB_ACTION.OUTPUT),
      Type.Literal(JOB_ACTION.INPUT),
      Type.Literal(JOB_ACTION.STOP),
    ]),
    input: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "For input only. Exact stdin text, including a newline to submit a line. Never send secrets.",
      })
    ),
    jobId: Type.Optional(
      Type.String({ description: "Job returned by run_command in this chat." })
    ),
    cursor: Type.Optional(
      Type.Integer({
        minimum: 0,
        description: "Replay from 0, or continue with nextCursor.",
      })
    ),
    maxBytes: Type.Optional(Type.Integer({ minimum: 1024, maximum: 32768 })),
    logVersion: Type.Optional(
      Type.Integer({
        minimum: 0,
        description: "Log version from the previous output page.",
      })
    ),
  },
  { additionalProperties: false }
)

/** Read logs, write interactive input or stop a command in the current session. */
export function job(executor: SandboxExecutor): AgentTool<typeof schema> {
  return {
    name: WORKSPACE_TOOL_NAME.JOB,
    label: "后台任务",
    parameters: schema,
    executionMode: "sequential",
    description:
      "List this chat's sandbox jobs, read stdout/stderr pages with nextCursor and logVersion, write stdin to an interactive job, or stop a process group. Check status and exitCode. Finished jobs are retained for 30 minutes or until capacity is needed.",
    async execute(_id, params, signal) {
      if ((params.action === JOB_ACTION.INPUT) !== (params.input !== undefined))
        throw new Error("仅 input 操作需要提供输入文本")
      if (
        (params.action === JOB_ACTION.LIST && params.jobId !== undefined) ||
        (params.action !== JOB_ACTION.LIST && !params.jobId)
      )
        throw new Error("output/input/stop 需要 jobId，list 不接受 jobId")
      if (
        params.action !== JOB_ACTION.OUTPUT &&
        (params.cursor !== undefined ||
          params.maxBytes !== undefined ||
          params.logVersion !== undefined)
      )
        throw new Error("仅 output 接受输出分页参数")
      const result = await executor.job(params, signal)
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        details: result,
      }
    },
  }
}
