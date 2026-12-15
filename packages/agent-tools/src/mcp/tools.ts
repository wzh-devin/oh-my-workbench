import { Type, validateToolArguments, type Tool } from "@mariozechner/pi-ai"
import type { AgentTool } from "@mariozechner/pi-agent-core"
import {
  createFailures,
  type ActionInvoker,
  type FailCall,
} from "../actions.ts"
import { APP_FAILURE, MCP_MODE, MCP_TOOL, type McpMode } from "../enums.ts"
import { mcpServerSlug } from "./names.ts"

type McpToolDefinition = {
  name: string
  appMode: string
  description: string
  parametersJson: string
  readOnly: boolean
}

type McpServerManifest = {
  serverId: string
  name: string
  host: string
  tools: McpToolDefinition[]
}

export type McpToolConnection = {
  servers: McpServerManifest[]
  invoke: ActionInvoker
}

/** One granted tool under the name the model calls it by. */
type McpEntry = { tool: Tool; appMode: string; server: McpServerManifest }

// Granted definitions up to this estimated size are offered as direct tools; larger catalogs switch to search
// and call, so a server with many tools costs only its tool names in the system prompt.
const NATIVE_TOKEN_BUDGET = 2000
// Provider tool names allow at most 64 characters.
const MAX_TOOL_NAME = 64
const MAX_SEARCH_RESULTS = 8

/** Failure messages the model sees when an MCP tool rejects a call. */
const MCP_MESSAGE = {
  UNKNOWN_TOOL:
    "Unknown MCP tool. Use a name from available_mcp_servers or mcp_search.",
  CHECK_SCHEMA: "Call mcp_search with the tool name for its schema.",
} as const

const searchParameters = Type.Object(
  { query: Type.String({ minLength: 1 }) },
  { additionalProperties: false }
)
const callParameters = Type.Object(
  {
    tool: Type.String(),
    arguments: Type.Object({}, { additionalProperties: true }),
  },
  { additionalProperties: false }
)

/** Name every granted tool mcp__<server>__<tool>; a duplicate or overlong server name falls back to its ID. */
function qualifiedNames(servers: McpServerManifest[]) {
  const counts = new Map<string, number>()
  const slug = (server: McpServerManifest) => mcpServerSlug(server.name)
  for (const server of servers)
    counts.set(slug(server), (counts.get(slug(server)) ?? 0) + 1)
  return (server: McpServerManifest, tool: McpToolDefinition) => {
    const named = `${MCP_TOOL.PREFIX}${slug(server)}__${tool.name}`
    if (counts.get(slug(server)) === 1 && named.length <= MAX_TOOL_NAME)
      return named
    return `${MCP_TOOL.PREFIX}${server.serverId}__${tool.name}`.slice(
      0,
      MAX_TOOL_NAME
    )
  }
}

/** Offer granted MCP tools directly when small, otherwise through mcp_search and mcp_call. Go enforces grants and approvals. */
export function createMcpTools(connection: McpToolConnection) {
  const nameOf = qualifiedNames(connection.servers)
  const catalog = new Map<string, McpEntry>()
  const byMode = new Map<string, string>()
  let size = 0
  for (const server of connection.servers) {
    for (const definition of server.tools) {
      const name = nameOf(server, definition)
      catalog.set(name, {
        tool: {
          name,
          description: definition.description,
          parameters: JSON.parse(definition.parametersJson),
        },
        appMode: definition.appMode,
        server,
      })
      byMode.set(definition.appMode, name)
      size += name.length + definition.description.length
      size += definition.parametersJson.length
    }
  }
  // A rough four characters per token is enough to pick the mode.
  const mode: McpMode =
    size / 4 <= NATIVE_TOKEN_BUDGET ? MCP_MODE.NATIVE : MCP_MODE.DEFERRED
  const failures = createFailures()
  const fail: FailCall = failures.fail

  /** Run one granted tool through the Go policy boundary, which validates arguments again and asks for approval. */
  async function run(
    id: string,
    entry: McpEntry,
    values: unknown,
    signal?: AbortSignal
  ) {
    let reply: Awaited<ReturnType<ActionInvoker>>
    try {
      reply = await connection.invoke(
        id,
        entry.appMode,
        JSON.stringify(values),
        signal
      )
    } catch (error) {
      fail(
        id,
        signal?.aborted ? APP_FAILURE.CANCELLED : APP_FAILURE.APP_ERROR,
        error instanceof Error ? error.message : String(error)
      )
    }
    return {
      content: [{ type: "text" as const, text: reply.modelData }],
      details: { receipt: reply.receipt },
    }
  }

  /** Render the schemas of the named tools still granted; search results and their restores share this shape. */
  function schemas(names: string[]) {
    return JSON.stringify({
      tools: names.flatMap((name) => {
        const entry = catalog.get(name)
        return entry
          ? [
              {
                tool: name,
                description: entry.tool.description,
                parameters: entry.tool.parameters,
              },
            ]
          : []
      }),
    })
  }

  const direct: AgentTool[] = [...catalog.values()].map((entry) => ({
    ...entry.tool,
    label: entry.tool.name,
    executionMode: "sequential" as const,
    /** Pi already validated the arguments against this tool's own schema. */
    execute: (id: string, args: unknown, signal?: AbortSignal) =>
      run(id, entry, args, signal),
  }))

  const search: AgentTool<typeof searchParameters> = {
    name: MCP_TOOL.SEARCH,
    label: MCP_TOOL.SEARCH,
    description:
      "Find MCP tools by keywords, tool name or server name, and get their schemas for mcp_call.",
    parameters: searchParameters,
    executionMode: "sequential",
    /** Rank tools by how many query terms their name, server and description contain. */
    async execute(_id, args) {
      const terms = args.query.toLowerCase().split(/\s+/).filter(Boolean)
      const ranked = [...catalog.entries()]
        .map(([name, entry]) => {
          const text =
            `${name} ${entry.server.name} ${entry.tool.description}`.toLowerCase()
          return {
            name,
            score: terms.filter((term) => text.includes(term)).length,
          }
        })
        .filter((match) => match.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_SEARCH_RESULTS)
        .map((match) => match.name)
      return {
        content: [{ type: "text", text: schemas(ranked) }],
        details: { receipt: JSON.stringify({ tools: ranked }) },
      }
    },
  }

  const call: AgentTool<typeof callParameters> = {
    name: MCP_TOOL.CALL,
    label: MCP_TOOL.CALL,
    description:
      "Call an MCP tool by its name with arguments matching its schema from mcp_search.",
    parameters: callParameters,
    executionMode: "sequential",
    /** Validate against the tool's own schema here; the error points back to mcp_search. */
    async execute(id, args, signal) {
      const entry = catalog.get(args.tool)
      if (!entry) fail(id, APP_FAILURE.UNKNOWN_MODE, MCP_MESSAGE.UNKNOWN_TOOL)
      let values: unknown
      try {
        values = validateToolArguments(entry.tool, {
          type: "toolCall",
          id,
          name: entry.tool.name,
          arguments: args.arguments,
        })
      } catch (error) {
        fail(
          id,
          APP_FAILURE.INVALID_ARGUMENTS,
          `${error instanceof Error ? error.message : String(error)}\n${MCP_MESSAGE.CHECK_SCHEMA}`
        )
      }
      return run(id, entry, values, signal)
    },
  }

  /**
   * Project a call to the shape of its real arguments with only known identifiers: mcp_call keeps the tool name,
   * a direct tool and a search keep nothing, since their arguments are business data or free text.
   */
  function callArgs(toolName: string, args: unknown) {
    if (
      toolName === MCP_TOOL.CALL &&
      args &&
      typeof args === "object" &&
      "tool" in args &&
      typeof args.tool === "string" &&
      catalog.has(args.tool)
    )
      return { tool: args.tool }
    return {}
  }

  /** Re-render a search receipt with the schemas of tools still granted. */
  function restore(receipt: string) {
    const { tools } = JSON.parse(receipt)
    return Array.isArray(tools) ? schemas(tools) : undefined
  }

  return {
    mode,
    tools: mode === MCP_MODE.NATIVE ? direct : [search, call],
    servers: connection.servers.map((server) => ({
      id: server.serverId,
      name: server.name,
      host: server.host,
      tools: server.tools.map((tool) => byMode.get(tool.appMode)!),
    })),
    callArgs,
    restore,
    failureReason: (id: string) =>
      failures.take(id, APP_FAILURE.INVALID_ARGUMENTS),
  }
}
