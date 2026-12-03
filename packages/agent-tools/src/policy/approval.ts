import type { AgentState } from "@mariozechner/pi-agent-core"
import { WORKSPACE_TOOL_NAME } from "../tool-names.ts"
import { ApprovalMode, type ApprovalRequester } from "../type.ts"

export type AnyAgentTool = AgentState["tools"][number]

/** 高危工具集合：会改写工作区文件或执行任意 shell 命令。 */
const HIGH_RISK_TOOLS = new Set<string>([
  WORKSPACE_TOOL_NAME.WRITE_FILE,
  WORKSPACE_TOOL_NAME.RUN_COMMAND,
])

/** 判断指定工具在当前审批模式下是否需要人工确认。 */
export function needApproval(toolName: string, mode: ApprovalMode): boolean {
  if (mode === ApprovalMode.FULL) {
    return false
  }
  if (mode === ApprovalMode.AUTO) {
    return toolName === WORKSPACE_TOOL_NAME.RUN_COMMAND
  }
  return HIGH_RISK_TOOLS.has(toolName)
}

/** 装饰器：为工具集包装高危审批守卫，用户拒绝时抛错中止本次工具执行。 */
export function withApprovalPolicy<T extends AnyAgentTool>(
  tools: readonly T[],
  mode: ApprovalMode,
  requestApproval?: ApprovalRequester
): T[] {
  if (mode === ApprovalMode.FULL || !requestApproval) {
    return [...tools]
  }

  return tools.map((tool) => {
    if (!needApproval(tool.name, mode)) {
      return tool
    }
    return {
      ...tool,
      async execute(toolCallId, params: unknown, signal, onUpdate) {
        const decision = await requestApproval(
          {
            toolCallId,
            toolName: tool.name,
            argsJson: JSON.stringify(params ?? {}),
          },
          signal
        )
        if (!decision.approved) {
          throw new Error(decision.reason || "用户已拒绝执行该操作")
        }
        return tool.execute(toolCallId, params, signal, onUpdate)
      },
    }
  })
}
