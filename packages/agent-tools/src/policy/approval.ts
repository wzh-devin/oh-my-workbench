import type { AgentState } from "@mariozechner/pi-agent-core"
import {
  APPROVAL_MODE,
  WORKSPACE_TOOL_NAME,
  type ApprovalMode,
} from "../enums.ts"

export type AnyAgentTool = AgentState["tools"][number]

export type ToolApprovalInput = {
  toolCallId: string
  toolName: string
  argsJson: string
}

export type ToolApprovalDecision = {
  approved: boolean
  reason?: string
}

export type ApprovalRequester = (
  input: ToolApprovalInput,
  signal?: AbortSignal
) => Promise<ToolApprovalDecision>

const HIGH_RISK_TOOLS = new Set<string>([
  WORKSPACE_TOOL_NAME.WRITE_FILE,
  WORKSPACE_TOOL_NAME.EDIT_FILE,
  WORKSPACE_TOOL_NAME.DELETE_FILE,
  WORKSPACE_TOOL_NAME.RUN_COMMAND,
])

/** 删除与执行命令在 ASK、AUTO 下都需要审批。 */
export function needApproval(toolName: string, mode: ApprovalMode): boolean {
  if (mode === APPROVAL_MODE.FULL) {
    return false
  }

  if (mode === APPROVAL_MODE.AUTO) {
    return (
      toolName === WORKSPACE_TOOL_NAME.RUN_COMMAND ||
      toolName === WORKSPACE_TOOL_NAME.DELETE_FILE
    )
  }

  return HIGH_RISK_TOOLS.has(toolName)
}

/** 复用统一审批入口，缺少审批通道时不得放行高危操作。 */
export function withApprovalPolicy<T extends AnyAgentTool>(
  tools: readonly T[],
  mode: ApprovalMode,
  requestApproval?: ApprovalRequester
): T[] {
  if (mode === APPROVAL_MODE.FULL) {
    return [...tools]
  }

  return tools.map((tool) => {
    if (!needApproval(tool.name, mode)) {
      return tool
    }

    return {
      ...tool,

      async execute(toolCallId, params: unknown, signal, onUpdate) {
        signal?.throwIfAborted()

        if (!requestApproval) {
          throw new Error("当前操作需要审批，但审批通道不可用")
        }

        const decision = await requestApproval(
          {
            toolCallId,
            toolName: tool.name,
            argsJson: JSON.stringify(params ?? {}),
          },
          signal
        )

        signal?.throwIfAborted()

        if (!decision.approved) {
          throw new Error(decision.reason || "用户已拒绝执行该操作")
        }

        return tool.execute(toolCallId, params, signal, onUpdate)
      },
    }
  })
}
