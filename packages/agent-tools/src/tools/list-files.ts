import { Type } from "@mariozechner/pi-ai"
import type { WorkspaceStorageClient } from "../workspace/client.ts"
import type { AgentTool } from "@mariozechner/pi-agent-core"
import { WORKSPACE_TOOL_NAME } from "../tool-names.ts"

const paramsSchema = Type.Object({
  path: Type.Optional(
    Type.String({
      description: "相对工作区根目录的子目录路径，留空表示根目录",
    })
  ),
})

export function createListFilesTool(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.LIST_FILES,
    label: "列出目录",
    description: "列出工作区指定目录下的文件和子目录（不启动沙箱）",
    parameters: paramsSchema,
    executionMode: "parallel",
    async execute(_toolCallId, params, signal) {
      const rawPath = (params.path ?? "").trim()
      // 将模型常见的根目录写法（"/"、"."、"./"）归一化为空串，其余路径原样交给存储层校验安全边界。
      const normalizedPath =
        rawPath === "/" || rawPath === "." || rawPath === "./" ? "" : rawPath
      const items = await storage.listFiles(normalizedPath, signal)
      const text =
        items.length === 0
          ? "(空目录)"
          : items
              .map((item) => `${item.isDir ? "[dir] " : ""}${item.path}`)
              .join("\n")
      return {
        content: [{ type: "text", text }],
        details: { count: items.length },
      }
    },
  }
}
