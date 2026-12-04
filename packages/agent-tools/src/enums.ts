/** 工作区文件与沙箱命令工具名。 */
export const WORKSPACE_TOOL_NAME = {
  LIST_FILES: "list_files",
  READ_FILE: "read_file",
  WRITE_FILE: "write_file",
  RUN_COMMAND: "run_command",
} as const

export type WorkspaceToolName =
  (typeof WORKSPACE_TOOL_NAME)[keyof typeof WORKSPACE_TOOL_NAME]

/** 计划执行进度相关工具名。 */
export const PLAN_TOOL_NAME = {
  UPDATE_PLAN: "update_plan",
} as const

export type PlanToolName =
  (typeof PLAN_TOOL_NAME)[keyof typeof PLAN_TOOL_NAME]

/** 计划步骤汇报状态。 */
export const PLAN_STEP_STATUS = {
  IN_PROGRESS: "in_progress",
  COMPLETED: "completed",
  FAILED: "failed",
} as const

export type PlanStepStatus =
  (typeof PLAN_STEP_STATUS)[keyof typeof PLAN_STEP_STATUS]

/** 工具执行审批策略模式。 */
export const APPROVAL_MODE = {
  ASK: "ask",
  AUTO: "auto",
  FULL: "full",
} as const

export type ApprovalMode =
  (typeof APPROVAL_MODE)[keyof typeof APPROVAL_MODE]
