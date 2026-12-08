import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME, WORKSPACE_LIMITS } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const paramsSchema = Type.Object({
  path: Type.String({
    minLength: 1,
    description: "File path relative to the workspace root.",
  }),
  offset: Type.Optional(
    Type.Integer({
      minimum: 0,
      description:
        "Byte offset. For subsequent pages, use nextOffset returned by the server.",
    })
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: WORKSPACE_LIMITS.MIN_PAGE_BYTES,
      maximum: WORKSPACE_LIMITS.MAX_PAGE_BYTES,
      default: WORKSPACE_LIMITS.PAGE_BYTES,
    })
  ),
  version: Type.Optional(
    Type.String({
      description:
        "Required for subsequent pages: the version returned by the previous page.",
    })
  ),
})

/** 单次只返回一个 UTF-8 片段，分页推进由调用方按需要决定。 */
export function readFile(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.READ_FILE,
    label: "读取文件",
    description:
      "Read one UTF-8 file segment without starting a sandbox. Returns content, offset, nextOffset, hasMore, and version. Retain version for subsequent reads or edit_file. Do not assume one page contains the complete file.",
    parameters: paramsSchema,
    executionMode: "parallel",
    async execute(_toolCallId, params, signal) {
      const page = await storage.readFile(params, signal)
      return {
        content: [{ type: "text", text: JSON.stringify(page) }],
        details: { path: params.path, ...page },
      }
    },
  }
}
