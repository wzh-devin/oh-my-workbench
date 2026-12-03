import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../tool-names.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const paramsSchema = Type.Object({
  path: Type.String({ description: "相对工作区根目录的文件路径" }),
})

export function createReadFileTool(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.READ_FILE,
    label: "读取文件",
    description: "读取工作区内的文本文件内容（不启动沙箱）",
    parameters: paramsSchema,
    executionMode: "parallel",
    async execute(_toolCallId, params, signal) {
      const content = await storage.readFile(params.path, signal)
      return {
        content: [{ type: "text", text: content }],
        details: { path: params.path },
      }
    },
  }
}
