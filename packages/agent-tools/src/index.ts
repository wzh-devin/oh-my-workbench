import type { AgentTool } from "@mariozechner/pi-agent-core"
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

/** 根据工作区绑定快照装配完整的 Pi 工具集：文件面与算力面各自独立，高危工具按审批策略拦截。 */
export function createWorkspaceTools(
  cfg: WorkspaceToolsConfig
): AgentTool<any>[] {
  const storage = new WorkspaceStorageClient(cfg)
  const executor = new SandboxExecutor(cfg)
  const tools: AgentTool<any>[] = [
    createListFilesTool(storage),
    createReadFileTool(storage),
    createWriteFileTool(storage),
    createRunCommandTool(executor),
  ]
  return withApprovalPolicy(
    tools,
    cfg.approvalMode ?? ApprovalMode.ASK,
    cfg.requestApproval
  )
}
