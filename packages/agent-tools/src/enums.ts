/** 工作区文件与沙箱命令工具名。 */
export const WORKSPACE_TOOL_NAME = {
  DISCOVER: "workspace_tools",
  LOAD_SANDBOX: "load_sandbox",
  READ: "read",
  READ_IMAGE: "read_image",
  SEARCH: "search",
  APPLY_PATCH: "apply_patch",
  JOB: "job",
  WRITE_FILE: "write_file",
  DELETE_FILE: "delete_file",
  RUN_COMMAND: "run_command",
  MANAGE_SANDBOX_PACKAGES: "manage_sandbox_packages",
  // Persisted chat events use these names to render calls made before the tool migration.
  PACKAGES: "sandbox_packages",
  LIST_FILES: "list_files",
  READ_FILE: "read_file",
  EDIT_FILE: "edit_file",
  OFFICE_PARSE: "office_parse",
} as const

/** Resolve persisted calls and pending approvals without registering a second executable tool. */
export function currentToolName(name: string): string {
  return name === WORKSPACE_TOOL_NAME.PACKAGES
    ? WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES
    : name
}

export type WorkspaceToolName =
  (typeof WORKSPACE_TOOL_NAME)[keyof typeof WORKSPACE_TOOL_NAME]

/** 模型可见的分页预算，与存储接口约束保持一致。 */
export const WORKSPACE_LIMITS = {
  PAGE_ENTRIES: 50,
  MAX_PAGE_ENTRIES: 200,
  PAGE_BYTES: 8192,
  MIN_PAGE_BYTES: 256,
  MAX_PAGE_BYTES: 32768,
} as const

/** Office / PDF 文档解析模式。 */
export const OFFICE_PARSE_MODE = {
  OUTLINE: "outline",
  CONTENT: "content",
} as const

export type OfficeParseMode =
  (typeof OFFICE_PARSE_MODE)[keyof typeof OFFICE_PARSE_MODE]

/** 支持的 Office / PDF 文档格式标识。 */
export const OFFICE_FILE_KIND = {
  DOCX: "docx",
  XLSX: "xlsx",
  PPTX: "pptx",
  PDF: "pdf",
} as const

export type OfficeFileKind =
  (typeof OFFICE_FILE_KIND)[keyof typeof OFFICE_FILE_KIND]

/** 文本提取能力边界，始终随分页正文一起暴露给模型。 */
export const OFFICE_WARNING = {
  TEXT_ONLY: "仅提取文本；不还原排版，不执行宏、脚本或外部链接，也不进行 OCR。",
  VISUAL_CONTENT:
    "存在图片、图表、公式对象或嵌入内容，其视觉信息未提取，请结合原文件查看。",
  REVISIONS: "存在修订标记：正文采用接受插入、排除删除的视图，未还原修订历史。",
  SPREADSHEET_VALUES:
    "单元格保留地址、原始值、类型、样式编号和公式；不计算公式，缓存值可能过期，日期数值需结合格式解读。",
  AUXILIARY_CONTENT:
    "页眉页脚、批注、脚注或备注已作为独立文本区域列出，不代表原始版面位置。",
  EMPTY_PDF_PAGE:
    "选定范围存在无可提取文本的 PDF 页面，可能是扫描页或空白页；不能据此认定没有内容。",
  PDF_ORDER:
    "PDF 按文本内容流顺序提取；多栏、表格的阅读顺序和视觉信息需结合原文件确认。",
} as const

export type OfficeWarning = (typeof OFFICE_WARNING)[keyof typeof OFFICE_WARNING]

/** 解析 Worker 的进程内消息协议。 */
export const OFFICE_WORKER_MESSAGE = {
  RESULT: "result",
  ERROR: "error",
} as const

/** XLSX 单元格的源文件类型；保留原始值，不在解析时计算或格式化。 */
export const OFFICE_CELL_TYPE = {
  NUMBER: "n",
  BOOLEAN: "b",
  STRING: "str",
  ERROR: "e",
  DATE: "d",
  SHARED_STRING: "s",
  INLINE_STRING: "inlineStr",
} as const

export type OfficeCellType =
  (typeof OFFICE_CELL_TYPE)[keyof typeof OFFICE_CELL_TYPE]

/** 续读协议版本与文本位置单位。 */
export const OFFICE_CURSOR = { VERSION: 1, OFFSET_UNIT: "utf16" } as const

/** 计划执行进度相关工具名。 */
export const PLAN_TOOL_NAME = {
  UPDATE_PLAN: "update_plan",
} as const

export type PlanToolName = (typeof PLAN_TOOL_NAME)[keyof typeof PLAN_TOOL_NAME]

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

export type ApprovalMode = (typeof APPROVAL_MODE)[keyof typeof APPROVAL_MODE]

/** 资源保护触发即失败；这些上限不用于裁剪任何成功结果。 */
export const OFFICE_LIMITS = {
  FILE_BYTES: 20 * 1024 * 1024,
  ZIP_ENTRIES: 10000,
  ZIP_ENTRY_BYTES: 32 * 1024 * 1024,
  ZIP_TOTAL_BYTES: 128 * 1024 * 1024,
  TEXT_BYTES: 32 * 1024 * 1024,
  PARSE_TIMEOUT_MS: 30000,
  WORKER_HEAP_MB: 256,
  CONCURRENT_PARSERS: 2,
  PAGE_BYTES: 12000,
  MAX_PAGE_BYTES: 16000,
  MIN_PAGE_BYTES: 1024,
  CURSOR_CHARS: 512,
} as const

/** Result units and actions in the workspace tool protocols. */
export const SEARCH_OUTPUT = {
  FILES: "files",
  CONTENT: "content",
  COUNT: "count",
} as const
export const READ_KIND = {
  DIRECTORY: "directory",
  TEXT: "text",
  DOCUMENT: "document",
} as const
export const JOB_ACTION = {
  INPUT: "input",
  LIST: "list",
  OUTPUT: "output",
  STOP: "stop",
} as const
export const JOB_STATUS = {
  STARTING: "starting",
  RUNNING: "running",
  PAUSED: "paused",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
  TIMED_OUT: "timed_out",
  INTERRUPTED: "interrupted",
} as const

/** Actions the workspace panel can perform on a named sandbox service. */
export const SERVICE_ACTION = {
  PAUSE: "pause",
  RESUME: "resume",
  RESTART: "restart",
  KILL: "kill",
} as const

/** 工作台应用的工具协议，业务动作名由 Go 目录生成。 */
export const APP_TOOL = {
  LOAD: "load_app",
  INSPECT: "inspect_app",
  MANAGE: "manage_app",
  CREATE: "create_app",
  PUBLISH: "publish_app",
  CALL: "call_app",
  LOAD_MODE: "app.load",
  INSTALLED_PREFIX: "app.",
  PREFIX: "app_",
  ASSET_UPLOAD: "asset_upload",
  ASSET_UPLOAD_MODE: "asset.upload",
  ASSET_DETAIL_MODE: "asset.detail",
  LINK: "app_link",
} as const

/** 已安装技能的工具协议：load_skill 加载说明或读取技能内的文件。 */
export const SKILL_TOOL = {
  LOAD: "load_skill",
} as const

/**
 * MCP 工具协议：工具定义较小时每个已授权工具直接以 mcp__服务__工具 提供，
 * 较大时改为固定的 mcp_search 查定义、mcp_call 调用。
 */
export const MCP_TOOL = {
  PREFIX: "mcp__",
  SEARCH: "mcp_search",
  CALL: "mcp_call",
} as const

/** MCP 工具提供给模型的方式。 */
export const MCP_MODE = {
  NATIVE: "native",
  DEFERRED: "deferred",
} as const
export type McpMode = (typeof MCP_MODE)[keyof typeof MCP_MODE]

/** 应用操作的终态，上传选择器和处理中回执不属于已完成。 */
export const APP_RECEIPT_STATUS = {
  COMPLETED: "completed",
  FAILED: "failed",
} as const
export type AppReceiptStatus =
  (typeof APP_RECEIPT_STATUS)[keyof typeof APP_RECEIPT_STATUS]

/**
 * 应用、技能与 MCP 工具失败原因，只记类别不记业务参数，写入失败回执供排查与界面展示。
 * 参数在执行前被 Pi 的 Schema 校验拒绝时没有执行记录，按 INVALID_ARGUMENTS 归类。
 */
export const APP_FAILURE = {
  /** 参数不符合工具或操作的 Schema。 */
  INVALID_ARGUMENTS: "invalid_arguments",
  /** 请求了当前会话未引用的应用、未安装的技能或不存在的 MCP 工具。 */
  UNKNOWN_APP: "unknown_app",
  /** 操作不在本轮策略允许的应用目录中。 */
  UNKNOWN_MODE: "unknown_mode",
  /** 调用了尚未加载参数的操作。 */
  NOT_LOADED: "not_loaded",
  /** 应用拒绝或执行失败（校验、权限、数据错误）。 */
  APP_ERROR: "app_error",
  /** 调用被取消。 */
  CANCELLED: "cancelled",
} as const
export type AppFailure = (typeof APP_FAILURE)[keyof typeof APP_FAILURE]

/** Shared package operations exposed by the workspace sandbox. */
export const PACKAGE_ACTION = {
  VERSIONS: "versions",
  ACTIVATE: "activate",
  SCAN: "scan",
  SNAPSHOT: "snapshot",
  INSTALL: "install",
  REMOVE: "remove",
  REUSE: "reuse",
  POLICY: "policy",
} as const
export const PACKAGE_MANAGER = {
  APT: "apt",
  MISE: "mise",
  NPM: "npm",
  PIP: "pip",
} as const
export const PACKAGE_SCOPE = {
  IMAGE: "image",
  SHARED: "shared",
  WORKSPACE: "workspace",
  PROJECT: "project",
} as const
export const PACKAGE_SOURCE = {
  USER: "user",
  AGENT: "agent",
  IMAGE: "image",
  EXTERNAL: "external",
} as const
export type PackageManager =
  (typeof PACKAGE_MANAGER)[keyof typeof PACKAGE_MANAGER]
export type PackageScope = (typeof PACKAGE_SCOPE)[keyof typeof PACKAGE_SCOPE]
export type PackageAction = (typeof PACKAGE_ACTION)[keyof typeof PACKAGE_ACTION]
