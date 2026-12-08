import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const paramsSchema = Type.Object({
  path: Type.String({
    minLength: 1,
    description: "Destination file path relative to the workspace root.",
  }),
  content: Type.String({
    description: "The complete contents of the text file.",
  }),
})

/** 新建或明确要求的全文替换；局部修改使用 edit_file 节省上下文。 */
export function writeFile(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.WRITE_FILE,
    label: "写入文件",
    description:
      "Create or fully replace a text file of up to 2 MiB without starting a sandbox. Creates parent directories and replaces the file atomically. Prefer edit_file for changes to part of an existing file.",
    parameters: paramsSchema,
    executionMode: "sequential",
    async execute(_toolCallId, params, signal) {
      await storage.writeFile(params.path, params.content, signal)
      return {
        content: [{ type: "text", text: `已写入 ${params.path}` }],
        details: { path: params.path },
      }
    },
  }
}
