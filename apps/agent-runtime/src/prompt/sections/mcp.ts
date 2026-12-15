import { MCP_MODE } from "@workbench/agent-tools/enums"
import type { PromptSection } from "./types.ts"

/** Available remote MCP servers and their granted tools; present only when at least one tool is granted. */
export const mcpSection: PromptSection = {
  id: "mcp",
  when: (ctx) => ctx.mcpServers.length > 0,
  render: (ctx) =>
    [
      ctx.mcpMode === MCP_MODE.DEFERRED
        ? "Remote MCP tools need no reference. Get a tool's schema with mcp_search, then run it with mcp_call."
        : "Remote MCP tools need no reference. Call them directly by the names below.",
      "<available_mcp_servers>",
      ...ctx.mcpServers.map(
        (server) =>
          `- ${server.name} (${server.host}): ${server.tools.join(", ")}`
      ),
      "</available_mcp_servers>",
    ].join("\n"),
}
