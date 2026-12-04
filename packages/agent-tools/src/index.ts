import {
  APPROVAL_MODE,
  type ApprovalMode,
} from "./enums.ts"
import {
  SandboxExecutor,
  type ExecCommandOptions,
  type ExecCommandResult,
  type SandboxEndpoint,
  type SandboxExecConfig,
} from "./execution/sandbox-exec.ts"
import {
  needApproval,
  withApprovalPolicy,
  type AnyAgentTool,
  type ApprovalRequester,
  type ToolApprovalDecision,
  type ToolApprovalInput,
} from "./policy/approval.ts"
import { listFiles } from "./tools/list-files.ts"
import { readFile } from "./tools/read-file.ts"
import {
  updatePlan,
  type PlanStepReporter,
  type PlanStepUpdate,
} from "./tools/update-plan.ts"
import { runCommand } from "./tools/run-command.ts"
import { writeFile } from "./tools/write-file.ts"
import {
  WorkspaceStorageClient,
  type WorkspaceFileEntry,
  type WorkspaceStorageConfig,
} from "./workspace/client.ts"

export {
  APPROVAL_MODE,
  PLAN_STEP_STATUS,
  PLAN_TOOL_NAME,
  WORKSPACE_TOOL_NAME,
  type ApprovalMode,
  type PlanStepStatus,
  type PlanToolName,
  type WorkspaceToolName,
} from "./enums.ts"
export {
  listFiles,
  readFile,
  runCommand,
  updatePlan,
  writeFile,
  type PlanStepReporter,
  type PlanStepUpdate,
}
export {
  needApproval,
  withApprovalPolicy,
  type AnyAgentTool,
  type ApprovalRequester,
  type ToolApprovalDecision,
  type ToolApprovalInput,
}
export {
  WorkspaceStorageClient,
  type WorkspaceFileEntry,
  type WorkspaceStorageConfig,
}
export {
  SandboxExecutor,
  type ExecCommandOptions,
  type ExecCommandResult,
  type SandboxEndpoint,
  type SandboxExecConfig,
}

export type WorkspaceToolsConfig = WorkspaceStorageConfig &
  SandboxExecConfig & {
    approvalMode?: ApprovalMode
    requestApproval?: ApprovalRequester
  }

/** 装配当前模式允许的工作区工具，只读规划不创建算力执行器。 */
export function createWorkspaceTools(
  cfg: WorkspaceToolsConfig,
  readOnly = false
): AnyAgentTool[] {
  const storage = new WorkspaceStorageClient(cfg)
  const readTools = [listFiles(storage), readFile(storage)]
  if (readOnly) return readTools

  const executor = new SandboxExecutor(cfg)
  return withApprovalPolicy(
    [...readTools, writeFile(storage), runCommand(executor)],
    cfg.approvalMode ?? APPROVAL_MODE.ASK,
    cfg.requestApproval
  )
}
