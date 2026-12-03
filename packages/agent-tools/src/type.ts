export const ApprovalMode = {
  ASK: "ask",
  AUTO: "auto",
  FULL: "full",
} as const

export type ApprovalMode = (typeof ApprovalMode)[keyof typeof ApprovalMode]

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
