import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const schema = Type.Object(
  {
    patch: Type.String({
      minLength: 1,
      description:
        "Wrap sections in *** Begin Patch and *** End Patch, one directive per line. Use *** Add File: path with +lines; *** Delete File: path; or *** Update File: path optionally followed by *** Move to: newPath. Each update hunk starts with a bare @@ line. Prefix exact unique context with a space, removals with -, and insertions with +.",
    }),
    versions: Type.Optional(
      Type.Array(Type.Object({ path: Type.String(), version: Type.String() }), {
        maxItems: 20,
        description:
          'Required for every update, move source, and deletion. Copy path and version from read, e.g. [{"path":"src/main.ts","version":"<version from read>"}]. Omit only for an add-only patch.',
      })
    ),
  },
  { additionalProperties: false }
)

/** Submits one reviewed multi-file patch and exposes exactly which sections were published. */
export function applyPatch(
  storage: WorkspaceStorageClient
): AgentTool<typeof schema> {
  return {
    name: WORKSPACE_TOOL_NAME.APPLY_PATCH,
    label: "应用补丁",
    parameters: schema,
    executionMode: "sequential",
    description:
      "Apply up to 20 ordered text-file changes. To change an existing file, send both patch and versions. All sections are preflighted. An I/O failure during publication may leave earlier sections applied. Inspect receipts before retrying.",
    async execute(_id, params, signal) {
      const result = await storage.applyPatch(params, signal)
      if (!result.complete)
        throw new Error(
          "补丁未全部完成，请核对逐项结果。\n" + JSON.stringify(result)
        )
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        details: result,
      }
    },
  }
}
