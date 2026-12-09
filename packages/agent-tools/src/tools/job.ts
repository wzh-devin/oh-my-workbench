import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { JOB_ACTION, WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { SandboxExecutor } from "../execution/sandbox-exec.ts"

const schema = Type.Object(
  {
    action: Type.Union([
      Type.Literal(JOB_ACTION.LIST),
      Type.Literal(JOB_ACTION.OUTPUT),
      Type.Literal(JOB_ACTION.STOP),
    ]),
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

/** Lists, reads or stops commands belonging to the current session. */
export function job(executor: SandboxExecutor): AgentTool<typeof schema> {
  return {
    name: WORKSPACE_TOOL_NAME.JOB,
    label: "后台任务",
    parameters: schema,
    executionMode: "sequential",
    description:
      "List this chat's sandbox jobs, read stdout/stderr pages with nextCursor and logVersion, or stop a process group. Check status and exitCode. Finished jobs are retained for 30 minutes or until capacity is needed.",
    async execute(_id, params, signal) {
      if (
        (params.action === JOB_ACTION.LIST && params.jobId !== undefined) ||
        (params.action !== JOB_ACTION.LIST && !params.jobId)
      )
        throw new Error("output/stop 需要 jobId，list 不接受 jobId")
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
