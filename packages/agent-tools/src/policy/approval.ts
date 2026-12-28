import type { AgentState } from "@mariozechner/pi-agent-core"
import {
  APPROVAL_MODE,
  JOB_ACTION,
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
  WORKSPACE_TOOL_NAME.APPLY_PATCH,
  WORKSPACE_TOOL_NAME.DELETE_FILE,
  WORKSPACE_TOOL_NAME.RUN_COMMAND,
])

/** Apply command approval to input that can execute further commands in a running shell. */
export function needApproval(
  toolName: string,
  mode: ApprovalMode,
  params?: unknown
): boolean {
  if (mode === APPROVAL_MODE.FULL) {
    return false
  }

  if (toolName === WORKSPACE_TOOL_NAME.JOB) {
    // An initial call without arguments determines whether to install the policy wrapper.
    return (
      !params ||
      typeof params !== "object" ||
      !("action" in params) ||
      params.action === JOB_ACTION.INPUT
    )
  }
  if (
    toolName === WORKSPACE_TOOL_NAME.APPLY_PATCH &&
    mode === APPROVAL_MODE.AUTO
  ) {
    if (
      !params ||
      typeof params !== "object" ||
      !("patch" in params) ||
      typeof params.patch !== "string"
    )
      return true
    // Storage only accepts these literal headers for operations that remove a source.
    return /^\*\*\* (?:Delete File: |Move to: )/m.test(params.patch)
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

        if (!needApproval(tool.name, mode, params))
          return tool.execute(toolCallId, params, signal, onUpdate)
        const argsJson = JSON.stringify(params ?? {})
        if (!requestApproval) {
          throw new Error("当前操作需要审批，但审批通道不可用")
        }

        const decision = await requestApproval(
          {
            toolCallId,
            toolName: tool.name,
            argsJson,
          },
          signal
        )

        signal?.throwIfAborted()

        if (!decision.approved) {
          throw new Error(decision.reason || "用户已拒绝执行该操作")
        }

        return tool.execute(toolCallId, JSON.parse(argsJson), signal, onUpdate)
      },
    }
  })
}
