import { Type } from "@mariozechner/pi-ai"
import type { WorkspaceStorageClient } from "../workspace/client.ts"
import type { AgentTool } from "@mariozechner/pi-agent-core"
import { WORKSPACE_TOOL_NAME, WORKSPACE_LIMITS } from "../enums.ts"

const paramsSchema = Type.Object({
  path: Type.Optional(
    Type.String({
      description:
        "Directory path relative to the workspace root. Omit or leave empty for the root directory.",
    })
  ),
  offset: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Use nextOffset from the previous page; do not calculate it yourself.",
    })
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: WORKSPACE_LIMITS.MAX_PAGE_ENTRIES,
      default: WORKSPACE_LIMITS.PAGE_ENTRIES,
    })
  ),
  version: Type.Optional(
    Type.String({
      description:
        "For subsequent pages, pass the previous page's version. Restart from the first page if the directory changes.",
    })
  ),
})

/** 目录预算与续页元数据原样返回，不自动遍历全部目录。 */
export function listFiles(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.LIST_FILES,
    label: "列出目录",
    description:
      "List one page of directory entries without starting a sandbox. Returns items, hasMore, nextOffset, and version. When hasMore is true, the listing is incomplete.",
    parameters: paramsSchema,
    executionMode: "parallel",
    async execute(_toolCallId, params, signal) {
      const rawPath = params.path ?? ""
      // 将模型常见的根目录写法（"/"、"."、"./"）归一化为空串，其余路径原样交给存储层校验安全边界。
      const normalizedPath =
        rawPath === "/" || rawPath === "." || rawPath === "./" ? "" : rawPath
      const page = await storage.listFiles(
        { ...params, path: normalizedPath },
        signal
      )
      return {
        content: [{ type: "text", text: JSON.stringify(page) }],
        details: page,
      }
    },
  }
}
