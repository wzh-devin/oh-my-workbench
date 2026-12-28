import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import type { SandboxExecutor } from "../execution/sandbox-exec.ts"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"

const paramsSchema = Type.Object({
  command: Type.String({
    description:
      "Shell command in the isolated sandbox. Uses Bash when installed, otherwise /bin/sh.",
  }),
  interactive: Type.Optional(
    Type.Boolean({
      description:
        "Keep stdin open and return a jobId when ready. Use job input to send text and job output to read replies.",
    })
  ),
  terminal: Type.Optional(
    Type.Boolean({
      description:
        "Request an interactive PTY with combined stdout and stderr. Input may be echoed.",
    })
  ),
  env: Type.Optional(
    Type.Record(Type.String(), Type.String(), {
      description:
        "Non-secret environment variables for this command only. A named service retains them on restart. Do not override WORKSPACE_DIR or SANDBOX_*.",
    })
  ),
  workDir: Type.Optional(
    Type.String({ description: "Working subdirectory relative to /workspace." })
  ),
  serviceName: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 80,
      description:
        "Name for a long-running service. Run it in the foreground without '&'. Returns after launch, with no command deadline. Omit for ordinary commands.",
    })
  ),
  yieldTimeMs: Type.Optional(
    Type.Integer({
      minimum: 0,
      maximum: 60000,
      description:
        "For ordinary commands, return a jobId after this initial wait. Omit to wait for completion.",
    })
  ),
  timeoutSeconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
})

/** Starts approved commands and streams updates while waiting for the first result. */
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
      const serviceName = params.serviceName?.trim()
      if (
        params.serviceName !== undefined &&
        (!serviceName ||
          params.timeoutSeconds !== undefined ||
          params.yieldTimeMs !== undefined)
      )
        throw new Error("常驻服务需要名称，且不能指定超时或等待时长")
      const interactive = params.interactive || params.terminal
      if (interactive && params.yieldTimeMs !== undefined)
        throw new Error("交互任务启动后立即返回，不能另设等待时长")
      if (executor.supportsJobs) {
        let displayOutput = ""
        let displayedBytes = 0
        const result = await executor.runJob(params.command, {
          ...params,
          serviceName,
          signal,
          onChunk: (chunk) => {
            const remaining = 256 * 1024 - displayedBytes
            if (remaining <= 0) return
            if (Buffer.byteLength(chunk) > remaining) {
              const data = Buffer.from(chunk)
              let end = remaining
              while (end > 0 && (data[end] & 0xc0) === 0x80) end--
              chunk = data.subarray(0, end).toString() + "\n…"
            }
            displayedBytes += Buffer.byteLength(chunk)
            displayOutput += chunk
            onUpdate?.({
              content: [{ type: "text", text: chunk }],
              details: { chunk },
            })
          },
        })
        const receipt = `[jobId=${result.jobId} status=${result.status}${result.exitCode === null ? "" : " exitCode=" + result.exitCode}]`
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: { ...result, displayOutput: receipt + "\n" + displayOutput },
        }
      }
      if (serviceName || interactive || params.yieldTimeMs !== undefined)
        throw new Error("后台任务需要聊天会话")
      let streamed = ""
      const result = await executor.runCommand(params.command, {
        env: params.env,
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
