import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const paramsSchema = Type.Object({
  paths: Type.Array(Type.String({ minLength: 1 }), {
    minItems: 1,
    maxItems: 20,
    description:
      "Workspace-relative paths to files, directories, or both. Paths must be unique and must not contain one another.",
  }),
  recursive: Type.Optional(
    Type.Boolean({
      default: false,
      description:
        "Recursively delete every directory in this batch. Defaults to deleting only files and empty directories.",
    })
  ),
})

/** 单个、批量、文件和目录共用一个工具，审批由装配层统一处理。 */
export function deleteFile(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.DELETE_FILE,
    label: "删除文件",
    description:
      "Delete workspace files or directories without starting a sandbox. Missing paths count as success. Batches are not transactional: failures may leave some targets deleted. Inspect the current state before retrying.",
    parameters: paramsSchema,
    executionMode: "sequential",

    async execute(_toolCallId, params, signal) {
      const results = await storage.deleteFile(params, signal)
      const text = JSON.stringify({ results })

      if (results.some((result) => result.code !== 0)) {
        throw new Error(
          `删除未全部完成，请根据逐项结果检查状态，不要直接重试。\n${text}`
        )
      }

      return {
        content: [{ type: "text", text }],
        details: { results },
      }
    },
  }
}
