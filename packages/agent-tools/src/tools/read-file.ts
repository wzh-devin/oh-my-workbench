import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const paramsSchema = Type.Object({
  path: Type.String({ description: "相对工作区根目录的文件路径" }),
})

export function readFile(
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
      if (content.includes("\u0000")) {
        throw new Error(
          `文件 ${params.path} 是二进制文件，不能使用 read_file 读取；Office/PDF 请使用 office_parse，图片等二进制文件请在沙箱中用脚本处理。`
        )
      }
      return {
        content: [{ type: "text", text: content }],
        details: { path: params.path },
      }
    },
  }
}
