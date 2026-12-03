export const WORKSPACE_TOOL_NAME = {
  LIST_FILES: "list_files",
  READ_FILE: "read_file",
  WRITE_FILE: "write_file",
  RUN_COMMAND: "run_command",
} as const

export type WorkspaceToolName =
  (typeof WORKSPACE_TOOL_NAME)[keyof typeof WORKSPACE_TOOL_NAME]
