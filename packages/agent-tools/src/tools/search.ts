import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { SEARCH_OUTPUT, WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const schema = Type.Object(
  {
    path: Type.Optional(
      Type.String({
        description:
          "Workspace-relative directory to search recursively, or one file to search directly. Defaults to the workspace root.",
      })
    ),
    glob: Type.Optional(
      Type.String({
        description:
          "Match paths relative to the search directory, or the basename when path is a file. ** spans directories. Glob alone reads no file contents.",
      })
    ),
    query: Type.Optional(
      Type.String({
        minLength: 1,
        description: "Text to match within a line; literal by default.",
      })
    ),
    regex: Type.Optional(
      Type.Boolean({
        description: "Interpret query as a Go (RE2) regular expression.",
      })
    ),
    output: Type.Optional(
      Type.Union([
        Type.Literal(SEARCH_OUTPUT.FILES),
        Type.Literal(SEARCH_OUTPUT.CONTENT),
        Type.Literal(SEARCH_OUTPUT.COUNT),
      ])
    ),
    contextLines: Type.Optional(
      Type.Integer({
        minimum: 0,
        maximum: 8,
        description: "Surrounding lines for content results.",
      })
    ),
    includeIgnored: Type.Optional(
      Type.Boolean({
        description:
          "Include VCS, dependency and build directories. .gitignore files are not evaluated.",
      })
    ),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    pageBytes: Type.Optional(Type.Integer({ minimum: 256, maximum: 32768 })),
    cursor: Type.Optional(
      Type.String({ description: "Continue with pagination.next." })
    ),
  },
  { additionalProperties: false }
)

/** Locates paths or text matches through the root-confined Go file service. */
export function search(
  storage: WorkspaceStorageClient
): AgentTool<typeof schema> {
  return {
    name: WORKSPACE_TOOL_NAME.SEARCH,
    label: "搜索工作区",
    parameters: schema,
    executionMode: "parallel",
    description:
      "Find workspace files by glob or UTF-8 text query. Return paths, merged line ranges, or occurrence counts. Use read for the full lines. Content searches skip files above 4 MiB and report incomplete.",
    async execute(_id, params, signal) {
      const result = await storage.search(params, signal)
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        details: result,
      }
    },
  }
}
