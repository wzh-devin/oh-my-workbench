import { MCP_TOOL } from "../enums.ts"

/** The server part of a model-facing tool name: its name with characters providers reject replaced. */
export function mcpServerSlug(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_")
}

/** Return the tool part of mcp__<server>__<tool> when it belongs to this server, by name or by ID. */
export function mcpToolOf(
  toolName: string,
  server: { id: string; name: string }
): string | undefined {
  for (const part of [mcpServerSlug(server.name), server.id]) {
    const prefix = `${MCP_TOOL.PREFIX}${part}__`
    if (toolName.startsWith(prefix)) return toolName.slice(prefix.length)
  }
}
