import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import type { SandboxExecutor } from "../execution/sandbox-exec.ts"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"

const paramsSchema = Type.Object({
  command: Type.String({
    description:
      "Bash command to execute inside the isolated sandbox container.",
  }),
  workDir: Type.Optional(
    Type.String({ description: "Working subdirectory relative to /workspace." })
  ),
  timeoutSeconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
})

export function runCommand(
  executor: SandboxExecutor
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.RUN_COMMAND,
    label: "执行命令",
    description:
      "Execute a shell command inside an isolated sandbox container and stream its output in real time.",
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
