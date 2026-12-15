import { APP_TOOL, MCP_TOOL, SKILL_TOOL } from "@workbench/agent-tools/enums"
import type { RunContextPart } from "../../runtime/types.ts"

/** 遮蔽后的历史工具输出：保留调用名称与参数（路径、ID），模型需要原文时可以重新执行。 */
const MASKED_OUTPUT =
  "<output omitted to save context; call the tool again if you need it/>"

/**
 * Render a portable history record without replaying provider-specific call IDs or signatures.
 * Masking keeps app outputs: they are short receipts or restored schemas the model still needs.
 */
export function pastToolCallBlock(
  part: RunContextPart,
  masked: boolean
): string {
  const status = part.isError ? "error" : part.toolStatus || "completed"
  const app =
    part.toolName === APP_TOOL.LOAD ||
    part.toolName === APP_TOOL.CALL ||
    part.toolName?.startsWith(APP_TOOL.PREFIX) ||
    part.toolName === SKILL_TOOL.LOAD ||
    part.toolName === MCP_TOOL.SEARCH ||
    part.toolName === MCP_TOOL.CALL ||
    part.toolName?.startsWith(MCP_TOOL.PREFIX)
  // Historical receipts use business IDs. The provider only knows the generic call_app tool.
  const name = part.toolName?.startsWith(APP_TOOL.PREFIX)
    ? APP_TOOL.CALL
    : part.toolName
  const lines = [`<past_tool_call name="${name ?? ""}" status="${status}">`]
  if (part.argsJson) {
    // The correction link identifies a provider call and belongs only to the UI timeline.
    const args =
      app && part.argsJson.includes('"retryOf"')
        ? JSON.stringify({ appMode: JSON.parse(part.argsJson).appMode })
        : part.argsJson
    lines.push(`<args>${args}</args>`)
  }
  if (part.output) {
    lines.push(
      masked && !app ? MASKED_OUTPUT : `<output>\n${part.output}\n</output>`
    )
  }
  lines.push("</past_tool_call>")
  return lines.join("\n")
}

/** Mark a history turn that stopped, failed or was interrupted, so the model does not treat it as finished. */
export function incompleteTurnNote(status: string): string {
  return `[This turn ended before completion: ${status}.]`
}
