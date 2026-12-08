import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const paramsSchema = Type.Object({
  path: Type.String({
    minLength: 1,
    description: "File path relative to the workspace root.",
  }),
  oldText: Type.String({
    minLength: 1,
    description:
      "Exact text to replace. Include enough context to match exactly once in the file.",
  }),
  newText: Type.String({
    description: "Replacement text. An empty string deletes the matched text.",
  }),
  version: Type.String({
    minLength: 1,
    description: "The version returned by the most recent read_file call.",
  }),
})

/** 局部修改只传输替换片段，复用写文件审批策略。 */
export function editFile(
  storage: WorkspaceStorageClient
): AgentTool<typeof paramsSchema> {
  return {
    name: WORKSPACE_TOOL_NAME.EDIT_FILE,
    label: "编辑文件",
    description:
      "Atomically edit a UTF-8 file of up to 2 MiB. oldText must match exactly once and version must still match. On a conflict, read the file again instead of blindly retrying or overwriting the entire file.",
    parameters: paramsSchema,
    executionMode: "sequential",
    async execute(_toolCallId, params, signal) {
      const result = await storage.editFile(params, signal)
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        details: result,
      }
    },
  }
}
