import type { McpMode } from "@workbench/agent-tools/enums"
import type { AppDirectoryEntry } from "../../runtime/types.ts"

/** What the current request enables; sections decide from it whether they apply. */
export type PromptContext = {
  workspaceReady: boolean
  planMode: boolean
  hasPlanProgressTool: boolean
  /** The model supports tools, so load_app and call_app are offered. */
  appTools: boolean
  appDirectory?: readonly AppDirectoryEntry[]
  /** Installed skills load_skill can disclose, in the order the API sent them. */
  skills: readonly { id: string; name: string; description: string }[]
  /** How MCP tools are offered; absent when no server has granted tools. */
  mcpMode?: McpMode
  /** Available MCP servers with the names of their granted tools. */
  mcpServers: readonly { name: string; host: string; tools: string[] }[]
}

/** One independently maintained part of the system prompt. */
export type PromptSection = {
  id: string
  when: (ctx: PromptContext) => boolean
  render: (ctx: PromptContext) => string
}
