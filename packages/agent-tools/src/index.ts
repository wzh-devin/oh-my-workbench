import { APPROVAL_MODE, type ApprovalMode } from "./enums.ts"
import {
  SandboxExecutor,
  type ExecCommandOptions,
  type ExecCommandResult,
  type SandboxEndpoint,
  type SandboxExecConfig,
} from "./execution/sandbox-exec.ts"
import {
  createOfficeParserRegistry,
  parsePageRange,
  resolveOfficeFileKind,
  type OfficeParseOptions,
  type OfficeParseResult,
  type OfficeParser,
  type OfficeParserOverrides,
} from "./parsers/office-parsers.ts"
import { ZipArchive } from "./parsers/zip-reader.ts"
import {
  needApproval,
  withApprovalPolicy,
  type AnyAgentTool,
  type ApprovalRequester,
  type ToolApprovalDecision,
  type ToolApprovalInput,
} from "./policy/approval.ts"
import { listFiles } from "./tools/list-files.ts"
import { officeParse } from "./tools/office-parse.ts"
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
import { deleteFile } from "./tools/delete-file.ts"
import { editFile } from "./tools/edit-file.ts"

export {
  APPROVAL_MODE,
  OFFICE_FILE_KIND,
  OFFICE_PARSE_MODE,
  OFFICE_WARNING,
  PLAN_STEP_STATUS,
  PLAN_TOOL_NAME,
  WORKSPACE_TOOL_NAME,
  WORKSPACE_LIMITS,
  type ApprovalMode,
  type OfficeFileKind,
  type OfficeParseMode,
  type OfficeWarning,
  type PlanStepStatus,
  type PlanToolName,
  type WorkspaceToolName,
} from "./enums.ts"
export {
  listFiles,
  officeParse,
  readFile,
  runCommand,
  updatePlan,
  writeFile,
  deleteFile,
  editFile,
  type PlanStepReporter,
  type PlanStepUpdate,
}
export {
  createOfficeParserRegistry,
  parsePageRange,
  resolveOfficeFileKind,
  ZipArchive,
  type OfficeParseOptions,
  type OfficeParseResult,
  type OfficeParser,
  type OfficeParserOverrides,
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
export type {
  WorkspaceDeleteParams,
  WorkspaceDeleteResult,
  WorkspaceEditParams,
  WorkspacePageParams,
  WorkspaceFilePage,
  WorkspaceDirectoryPage,
} from "./workspace/client.ts"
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
    /** 可选自定义 Office/PDF 解析器覆盖表。 */
    officeParsers?: OfficeParserOverrides
  }

/** 装配当前模式允许的工作区工具，只读规划不创建算力执行器，保留只读文件与文档解析能力。 */
export function createWorkspaceTools(
  cfg: WorkspaceToolsConfig,
  readOnly = false
): AnyAgentTool[] {
  const storage = new WorkspaceStorageClient(cfg)
  const readTools: AnyAgentTool[] = [
    listFiles(storage),
    readFile(storage),
    officeParse(storage, cfg.officeParsers),
  ]
  if (readOnly) return readTools

  const executor = new SandboxExecutor(cfg)
  return withApprovalPolicy(
    [
      ...readTools,
      writeFile(storage),
      runCommand(executor),
      deleteFile(storage),
      editFile(storage),
    ],
    cfg.approvalMode ?? APPROVAL_MODE.ASK,
    cfg.requestApproval
  )
}
