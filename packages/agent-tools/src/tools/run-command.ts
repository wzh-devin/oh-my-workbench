import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import type { SandboxExecutor } from "../execution/sandbox-exec.ts"
import { WORKSPACE_TOOL_NAME } from "../tool-names.ts"

const paramsSchema = Type.Object({
  command: Type.String({ description: "在隔离沙箱容器内执行的 bash 命令" }),
  workDir: Type.Optional(
    Type.String({ description: "相对 /workspace 的执行子目录" })
  ),
  timeoutSeconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
})

export function createRunCommandTool(
  executor: SandboxExecutor
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.RUN_COMMAND,
    label: "执行命令",
    description: "在隔离沙箱容器内执行 shell 命令并实时流式返回输出",
    parameters: paramsSchema,
    executionMode: "sequential",
    async execute(_toolCallId, params, signal, onUpdate) {
      let streamed = ""
      const result = await executor.runCommand(params.command, {
        workDir: params.workDir,
        timeoutSeconds: params.timeoutSeconds,
        signal,
        onChunk: (chunk) => {
          streamed += chunk
          onUpdate?.({
            content: [{ type: "text", text: streamed }],
            details: { chunk },
          })
        },
      })
      const summary = [
        result.output,
        `\n[exitCode=${result.exitCode}${result.timedOut ? " timedOut" : ""}${result.truncated ? " truncated" : ""}]`,
      ].join("")
      return { content: [{ type: "text", text: summary }], details: result }
    },
  }
}
