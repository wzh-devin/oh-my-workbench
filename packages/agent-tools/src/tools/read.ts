import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import {
  OFFICE_LIMITS,
  OFFICE_PARSE_MODE,
  READ_KIND,
  WORKSPACE_LIMITS,
  WORKSPACE_TOOL_NAME,
} from "../enums.ts"
import {
  createOfficeParserRegistry,
  type OfficeParserOverrides,
} from "../parsers/office-parsers.ts"
import { readDocument } from "../parsers/read-document.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const schema = Type.Object(
  {
    path: Type.String({
      description: "Known workspace-relative path. Use . for the root.",
      maxLength: 1024,
    }),
    startLine: Type.Optional(
      Type.Integer({
        minimum: 1,
        description: "First text line, numbered from 1.",
      })
    ),
    maxLines: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 4000,
        description: "Text line budget, default 200.",
      })
    ),
    limit: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: WORKSPACE_LIMITS.MAX_PAGE_ENTRIES,
        description: `Directory entries, default ${WORKSPACE_LIMITS.PAGE_ENTRIES}.`,
      })
    ),
    mode: Type.Optional(
      Type.Union(
        [
          Type.Literal(OFFICE_PARSE_MODE.OUTLINE),
          Type.Literal(OFFICE_PARSE_MODE.CONTENT),
        ],
        {
          description:
            "outline reads the structure or overview; content (default) reads the body text. Reading an outline does not mean the body has been read.",
        }
      )
    ),
    sheet: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 256,
        description:
          "XLSX only: sheet name (preferred) or 1-based index. Omit to read all sheets.",
      })
    ),
    pageRange: Type.Optional(
      Type.String({
        pattern: "^[1-9][0-9]*(-[1-9][0-9]*)?$",
        maxLength: 32,
        description:
          "PPTX/PDF only: inclusive page range, such as 1-5 or 3. Omit to read all pages.",
      })
    ),
    rowRange: Type.Optional(
      Type.String({
        pattern: "^[1-9][0-9]*(-[1-9][0-9]*)?$",
        maxLength: 32,
        description:
          "XLSX content mode only: inclusive range of actual row numbers; requires sheet. Omit to read all rows.",
      })
    ),
    pageBytes: Type.Optional(
      Type.Integer({
        minimum: WORKSPACE_LIMITS.MIN_PAGE_BYTES,
        maximum: WORKSPACE_LIMITS.MAX_PAGE_BYTES,
        description: "Text page budget. Office/PDF accepts 1024 to 16000.",
      })
    ),
    cursor: Type.Optional(
      Type.String({
        maxLength: 2048,
        description:
          "Use the entire pagination.next object as the next call's arguments. To jump to another startLine, omit cursor.",
      })
    ),
  },
  { additionalProperties: false }
)

/** Dispatches known paths by storage metadata and shares the existing bounded Office parser. */
export function read(
  storage: WorkspaceStorageClient,
  overrides?: OfficeParserOverrides
): AgentTool<typeof schema> {
  const parsers = createOfficeParserRegistry(overrides)
  return {
    name: WORKSPACE_TOOL_NAME.READ,
    label: "读取",
    parameters: schema,
    executionMode: "parallel",
    description:
      "Inspect a directory, UTF-8 text file, or Office/PDF document. Continue with pagination.next. Keep the version for edits and patches.",
    async execute(_id, params, signal) {
      const { mode, sheet, pageRange, rowRange, ...selection } = params
      const page = await storage.inspect(selection, signal)
      if (page.kind === READ_KIND.DOCUMENT) {
        if (
          params.startLine !== undefined ||
          params.maxLines !== undefined ||
          params.limit !== undefined
        )
          throw new Error("文档使用选区和 pageBytes 分页")
        if (
          params.pageBytes !== undefined &&
          (params.pageBytes < OFFICE_LIMITS.MIN_PAGE_BYTES ||
            params.pageBytes > OFFICE_LIMITS.MAX_PAGE_BYTES)
        )
          throw new Error("文档 pageBytes 必须介于 1024 和 16000")
        const doc = await readDocument(
          storage,
          parsers,
          params,
          page.version,
          signal
        )
        const result = {
          kind: page.kind,
          path: page.path,
          version: page.version,
          ...doc,
        }
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: { kind: page.kind, path: page.path, version: page.version },
        }
      }
      if (
        mode !== undefined ||
        sheet !== undefined ||
        pageRange !== undefined ||
        rowRange !== undefined
      )
        throw new Error("文档选区仅适用于 Office/PDF")
      return {
        content: [{ type: "text", text: JSON.stringify(page) }],
        details: page,
      }
    },
  }
}
