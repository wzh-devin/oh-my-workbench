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
} from "./policy/approval.ts"
import { createListFilesTool } from "./tools/list-files.ts"
import { createReadFileTool } from "./tools/read-file.ts"
import { createRunCommandTool } from "./tools/run-command.ts"
import { createWriteFileTool } from "./tools/write-file.ts"
import {
  ApprovalMode,
  type ApprovalRequester,
  type ToolApprovalDecision,
  type ToolApprovalInput,
} from "./type.ts"
import {
  WorkspaceStorageClient,
  type WorkspaceFileEntry,
  type WorkspaceStorageConfig,
} from "./workspace/client.ts"

export { WORKSPACE_TOOL_NAME, type WorkspaceToolName } from "./tool-names.ts"
export {
  ApprovalMode,
  type ApprovalRequester,
  type ToolApprovalDecision,
  type ToolApprovalInput,
}
export { needApproval, withApprovalPolicy, type AnyAgentTool }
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
  const readTools = [createListFilesTool(storage), createReadFileTool(storage)]
  if (readOnly) return readTools

  const executor = new SandboxExecutor(cfg)
  return withApprovalPolicy(
    [...readTools, createWriteFileTool(storage), createRunCommandTool(executor)],
    cfg.approvalMode ?? ApprovalMode.ASK,
    cfg.requestApproval
  )
}
