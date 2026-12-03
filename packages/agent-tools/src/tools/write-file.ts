import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../tool-names.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const paramsSchema = Type.Object({
  path: Type.String({ description: "相对工作区根目录的目标文件路径" }),
  content: Type.String({ description: "完整的文本文件内容" }),
})

export function createWriteFileTool(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.WRITE_FILE,
    label: "写入文件",
    description: "原子写入工作区内的文本文件（不启动沙箱）",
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
