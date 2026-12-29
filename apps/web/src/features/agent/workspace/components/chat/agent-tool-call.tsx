import { useEffect, useRef, useState } from "react"
import {
  APP_FAILURE,
  APP_TOOL,
  APP_RECEIPT_STATUS,
  JOB_STATUS,
  PACKAGE_ACTION,
  MCP_TOOL,
  READ_KIND,
  SKILL_TOOL,
  currentToolName,
  WORKSPACE_TOOL_NAME,
} from "@workbench/agent-tools/enums"
import {
  AlertCircleIcon,
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { ArcTextShimmer } from "@/components/arc/text-shimmer/text-shimmer"
import type { ToolPart } from "@/components/ai-elements/tool"
import { mcpToolOf } from "@workbench/agent-tools/mcp-names"
import {
  MENTION_KIND,
  mentionKind,
  type ChatMessagePart,
  type ChatPlanStep,
} from "../../api/chat-api"
import {
  TOOL_TITLES,
  JOB_STATUS_LABEL,
  type JobStatus,
  type AgentReference,
  type AgentToolCall,
} from "../../model/agent-state"
import { AgentFilePreview } from "../preview/agent-file-preview"
import { AgentMarkdown } from "./agent-markdown"
import { AgentShellOutput } from "./agent-shell-output"
import { AgentToolResult } from "./agent-tool-result"
import styles from "../../styles/agent-chat.module.css"

/** 应用工具失败回执中的原因类别对应的说明。 */
const APP_FAILURE_TEXT: Record<string, string> = {
  [APP_FAILURE.INVALID_ARGUMENTS]: "模型传入的参数不符合要求。",
  [APP_FAILURE.UNKNOWN_APP]: "该应用未在会话中引用，请先用 @ 引用。",
  [APP_FAILURE.UNKNOWN_MODE]: "当前会话或模式下没有这个操作，未执行。",
  [APP_FAILURE.NOT_LOADED]: "操作参数尚未加载，此次请求未执行。",
  [APP_FAILURE.APP_ERROR]: "应用拒绝了这次操作或执行出错。",
  [APP_FAILURE.CANCELLED]: "调用已取消。",
}

/** Map an MCP tool name back to the mode of its granted action, using the current server labels keyed by ID. */
function mcpActionMode(
  toolName: string,
  labels: ReadonlyMap<string, string>
): string | undefined {
  for (const [id, name] of labels) {
    if (mentionKind(id) !== MENTION_KIND.MCP) continue
    const tool = mcpToolOf(toolName, { id, name })
    if (tool) return `${id}.${tool}`
  }
}

/** Project one tool, linking a corrected attempt only after the Runtime's matching retry succeeds. */
export function projectToolCall(
  part: ChatMessagePart,
  knownFiles?: Map<string, string>,
  filePaths?: Set<string>,
  appLabels?: ReadonlyMap<string, string>,
  blocked?: Map<string, AgentToolCall>
): AgentToolCall | undefined {
  if (part.type !== "tool_call" || !part.toolCallId) return undefined
  const name = currentToolName(part.toolName ?? "tool")
  const states = {
    preparing: "input-streaming",
    running: "input-available",
    completed: "output-available",
    error: "output-error",
    interrupted: "output-denied",
  } as const
  const status = part.status ?? "completed"
  const isSuccess = status === "completed" && !part.isError
  let args: Record<string, unknown> = {}
  try {
    args = JSON.parse(part.argsJson ?? "{}") ?? {}
  } catch {
    // 流式准备阶段参数尚未完整，只展示工具状态。
  }
  const filePath =
    typeof args.path === "string"
      ? args.path.replace(/^(\.\/)+/, "")
      : undefined
  const command = typeof args.command === "string" ? args.command : undefined
  const paths = Array.isArray(args.paths)
    ? args.paths.filter((path): path is string => typeof path === "string")
    : []
  const packageDetail =
    name === WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES &&
    typeof args.name === "string"
      ? [args.manager, args.name, args.version, args.project]
          .filter(Boolean)
          .join(" · ")
      : undefined
  const detail =
    packageDetail ??
    command ??
    filePath ??
    (paths.length ? `${paths.length} 项 · ${paths.join("、")}` : undefined)

  let readFile: AgentToolCall["readFile"]
  let fileChange: AgentToolCall["fileChange"]

  // 路径标识独立于内容缓存；分页读取或命令使快照失效后，正文仍能打开文件。
  if (
    isSuccess &&
    filePath &&
    (name === WORKSPACE_TOOL_NAME.READ_IMAGE ||
      name === WORKSPACE_TOOL_NAME.READ_FILE ||
      name === WORKSPACE_TOOL_NAME.WRITE_FILE ||
      name === WORKSPACE_TOOL_NAME.EDIT_FILE)
  ) {
    filePaths?.add(filePath)
  }

  if (
    name === WORKSPACE_TOOL_NAME.READ &&
    isSuccess &&
    filePath &&
    part.output
  ) {
    // Only a complete text page can seed the baseline for a later write diff.
    try {
      const page = JSON.parse(part.output)
      if (page.kind !== READ_KIND.DIRECTORY) filePaths?.add(filePath)
      if (page.kind === READ_KIND.TEXT && typeof page.content === "string") {
        const partial = page.offset !== 0 || page.pagination?.hasMore !== false
        if (partial) knownFiles?.delete(filePath)
        else knownFiles?.set(filePath, page.content)
        readFile = { name: filePath, content: page.content, partial }
      }
    } catch {
      knownFiles?.delete(filePath)
    }
  } else if (
    name === WORKSPACE_TOOL_NAME.READ_FILE &&
    isSuccess &&
    filePath &&
    typeof part.output === "string"
  ) {
    // 历史消息保存的是原文；新协议明确携带片段偏移和版本。
    let content = part.output
    let partial = false
    try {
      const page = JSON.parse(part.output)
      if (
        page &&
        typeof page.content === "string" &&
        typeof page.offset === "number" &&
        typeof page.hasMore === "boolean" &&
        typeof page.version === "string"
      ) {
        content = page.content
        partial = page.offset > 0 || page.hasMore
      }
    } catch {
      // 旧工具返回的非 JSON 文本仍可正常预览。
    }
    if (partial) knownFiles?.delete(filePath)
    else knownFiles?.set(filePath, content)
    readFile = { name: filePath, content, partial }
  } else if (
    name === WORKSPACE_TOOL_NAME.WRITE_FILE &&
    filePath &&
    typeof args.content === "string"
  ) {
    const previousContent = knownFiles?.get(filePath) ?? ""
    fileChange = {
      oldFile: { name: filePath, contents: previousContent },
      newFile: { name: filePath, contents: args.content },
    }
    if (isSuccess) {
      knownFiles?.set(filePath, args.content)
    } else if (status === "error" || status === "interrupted") {
      knownFiles?.delete(filePath)
    }
  } else if (status !== "preparing" && status !== "running") {
    // 局部修改、目录删除及命令都可能使此前的完整文件快照失效，包括结果未确认的失败。
    if (name === WORKSPACE_TOOL_NAME.EDIT_FILE && filePath)
      knownFiles?.delete(filePath)
    if (name === WORKSPACE_TOOL_NAME.DELETE_FILE) {
      for (const knownPath of knownFiles?.keys() ?? []) {
        if (
          paths.some(
            (path) => knownPath === path || knownPath.startsWith(`${path}/`)
          )
        )
          knownFiles?.delete(knownPath)
      }
    }
    if (
      name === WORKSPACE_TOOL_NAME.RUN_COMMAND ||
      name === WORKSPACE_TOOL_NAME.APPLY_PATCH ||
      name === WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES ||
      name === WORKSPACE_TOOL_NAME.JOB
    )
      knownFiles?.clear()
  }

  // The trusted terminal receipt precedes command output and survives history truncation.
  const recordedStatus =
    name === WORKSPACE_TOOL_NAME.RUN_COMMAND && isSuccess
      ? /^\[jobId=[0-9a-f-]{36} status=(\w+)(?: exitCode=-?\d+)?\]\n/.exec(
          part.output ?? ""
        )?.[1]
      : undefined
  const jobStatus = Object.values(JOB_STATUS).find(
    (value) => value === recordedStatus
  )
  let title = TOOL_TITLES[name] ?? name
  if (name === WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES) {
    title =
      args.action === PACKAGE_ACTION.SCAN
        ? "检查沙箱工具"
        : args.action === PACKAGE_ACTION.VERSIONS
          ? "查询 Linux 软件版本"
          : part.output?.startsWith("已复用")
            ? "复用工具"
            : "安装工具或依赖"
  }
  const appTool =
    name === APP_TOOL.LOAD ||
    name === APP_TOOL.CALL ||
    name.startsWith(APP_TOOL.PREFIX)
  const mcpTool =
    name === MCP_TOOL.SEARCH ||
    name === MCP_TOOL.CALL ||
    name.startsWith(MCP_TOOL.PREFIX)
  // App calls record their mode; an MCP call is named by its tool, either directly or in mcp_call's tool argument.
  const mcpName =
    name === MCP_TOOL.CALL
      ? typeof args.tool === "string"
        ? args.tool
        : undefined
      : name.startsWith(MCP_TOOL.PREFIX)
        ? name
        : undefined
  const appMode =
    appTool && name !== APP_TOOL.LOAD && typeof args.appMode === "string"
      ? args.appMode
      : mcpName && appLabels
        ? mcpActionMode(mcpName, appLabels)
        : undefined
  if (name === APP_TOOL.LOAD && typeof args.appId === "string") {
    const app = appLabels?.get(args.appId)
    const modes = Array.isArray(args.modes) ? args.modes : []
    const titles = modes.map((mode) => appLabels?.get(mode))
    const prefix = `${app} · `
    if (!modes.length) {
      title = app ? `加载应用 · ${app}` : "加载应用"
    } else if (titles.includes(undefined)) {
      title = app ? `加载操作 · ${app}` : "加载应用操作"
    } else if (app && titles.every((label) => label?.startsWith(prefix))) {
      // Show a shared app name once when several operations are loaded together.
      title = `加载操作 · ${app} · ${titles.map((label) => label?.slice(prefix.length)).join("、")}`
    } else {
      title = `加载操作 · ${titles.join("、")}`
    }
  } else if (name === SKILL_TOOL.LOAD && typeof args.skill === "string") {
    // The file path shows as the detail.
    title = `${typeof args.path === "string" ? "读取技能文件" : "加载技能"} · ${appLabels?.get(args.skill) ?? args.skill}`
  } else if (appMode) {
    title =
      appLabels?.get(appMode) ??
      (appMode.startsWith(APP_TOOL.INSTALLED_PREFIX) ? "应用操作" : appMode)
  } else if (mcpName) {
    title = mcpName
  }
  const tool: AgentToolCall = {
    id: part.toolCallId,
    name,
    title,
    detail: detail && detail.length > 80 ? `${detail.slice(0, 80)}…` : detail,
    argsJson: part.argsJson,
    jobStatus,
    command: name === WORKSPACE_TOOL_NAME.RUN_COMMAND ? command : undefined,
    state: states[status === "completed" && part.isError ? "error" : status],
    appMode,
    output: part.output !== undefined ? { summary: part.output } : undefined,
    readFile,
    fileChange,
  }
  if (!appTool && !mcpTool && name !== SKILL_TOOL.LOAD) return tool

  if (
    part.output &&
    (tool.state === "output-error" || appMode === APP_TOOL.ASSET_UPLOAD_MODE)
  ) {
    try {
      const receipt = JSON.parse(part.output)
      if (
        tool.state === "output-error" &&
        typeof receipt?.reason === "string"
      ) {
        tool.error = APP_FAILURE_TEXT[receipt.reason]
        if (appMode && receipt.reason === APP_FAILURE.NOT_LOADED)
          blocked?.set(tool.id, tool)
      } else if (isSuccess && appMode === APP_TOOL.ASSET_UPLOAD_MODE) {
        tool.uploadCompleted =
          receipt?.status === APP_RECEIPT_STATUS.COMPLETED &&
          typeof receipt.id === "string" &&
          receipt.id.length > 0
      }
    } catch {
      // Older records may contain plain text, which remains visible without inferring an outcome.
      return tool
    }
  }
  if (isSuccess && appMode && typeof args.retryOf === "string") {
    const previous = blocked?.get(args.retryOf)
    if (
      previous?.appMode === appMode &&
      (appMode !== APP_TOOL.ASSET_UPLOAD_MODE || tool.uploadCompleted)
    )
      previous.corrected = true
  }
  return tool
}

/** 过程轨迹中的有序节点：保留模型中间说明文本与工具调用的真实时间交错顺序。 */
export type AgentProcessItem =
  | { kind: "text"; id: string; text: string }
  | { kind: "tool"; tool: AgentToolCall }

/** 将单条助手消息的有序 parts 拆分为“可折叠的过程轨迹（截至最后一个工具调用）”与“下方正文”。
 * 过程内的中间文本与下方正文保持完全一致的左对齐正文样式，因此流式输出最终回复时直接呈现为正常正文，
 * 若中途继续触发新工具也不会产生位置或字色跳变；运行结束后过程区自动折叠，仅保留最终正文。
 */
export function partitionMessageTimeline(
  parts: ChatMessagePart[],
  knownFiles?: Map<string, string>,
  filePaths?: Set<string>,
  appLabels?: ReadonlyMap<string, string>
): {
  processItems: AgentProcessItem[]
  finalText: string
} {
  let lastToolIdx = -1
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].type === "tool_call") lastToolIdx = i
  }

  if (lastToolIdx === -1) {
    const text = parts
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("\n")
    return { processItems: [], finalText: text }
  }

  const processItems: AgentProcessItem[] = []
  const blocked = new Map<string, AgentToolCall>()

  for (let i = 0; i <= lastToolIdx; i++) {
    const part = parts[i]
    if (part.type === "text") {
      const trimmed = (part.text ?? "").trim()
      if (trimmed) {
        processItems.push({ kind: "text", id: `thought-${i}`, text: trimmed })
      }
      continue
    }
    const tool = projectToolCall(
      part,
      knownFiles,
      filePaths,
      appLabels,
      blocked
    )
    if (tool) processItems.push({ kind: "tool", tool })
  }

  const finalText = parts
    .slice(lastToolIdx + 1)
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n")
    .trimStart()

  return { processItems, finalText }
}

/** 将毫秒耗时格式化为紧凑可读文案，配合 tabular-nums 避免数字抖动。 */
export function formatRunDuration(durationMs: number): string {
  const safeMs = Math.max(0, Math.round(durationMs))
  if (safeMs < 1000) return `${safeMs}ms`
  const totalSeconds = safeMs / 1000
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = Math.round(totalSeconds % 60)
  return `${minutes} 分 ${seconds} 秒`
}

/** 组装工具参数和实际执行共用同一行，文案随阶段更新。 */
function isActiveTool(tool: AgentToolCall) {
  return tool.state === "input-streaming" || tool.state === "input-available"
}

function activeToolTitle(tool: AgentToolCall) {
  return tool.state === "input-streaming"
    ? `正在准备${tool.title}`
    : `正在${tool.title}`
}

/**
 * 按计划步骤归组全部工具活动：保留每一步之间发生的所有工具调用（含已完成、执行中、失败与待确认），
 * 避免无 planStep 标记的工具在完成后被丢弃；已完成步骤默认折叠记录、按需点击展开。
 */
export function getPlanToolActivity(
  parts: readonly ChatMessagePart[],
  steps: readonly ChatPlanStep[],
  approvalToolId?: string,
  appLabels?: ReadonlyMap<string, string>
): Map<number, AgentToolCall[]> {
  const groups = new Map<number, AgentToolCall[]>()
  const blocked = new Map<string, AgentToolCall>()
  const activeStepNumber =
    steps.findIndex((step) => step.status === "in_progress") + 1
  const failedStepNumber =
    steps.findIndex((step) => step.status === "failed") + 1
  let lastStep = 0

  for (const part of parts) {
    if (part.type !== "tool_call") continue
    const tool = projectToolCall(part, undefined, undefined, appLabels, blocked)
    if (!tool) continue
    const running = part.status === "preparing" || part.status === "running"
    const step = part.planStep ?? 0
    const hasValidStep = step >= 1 && step <= steps.length
    if (hasValidStep) lastStep = step

    const lastStepCompleted =
      lastStep > 0 && steps[lastStep - 1]?.status === "completed"
    const group = hasValidStep
      ? step
      : activeStepNumber > 0 && (lastStep === 0 || lastStepCompleted)
        ? activeStepNumber
        : lastStep > 0 && !lastStepCompleted
          ? lastStep
          : failedStepNumber > 0
            ? failedStepNumber
            : 0

    const items = groups.get(group) ?? []
    items.push(
      running && tool.id === approvalToolId
        ? { ...tool, state: "approval-requested" }
        : tool
    )
    groups.set(group, items)
  }
  return groups
}

const MAX_PLAN_TOOL_ITEMS = 3

/** 计划内的工具子行复用聊天工具的实时文案和扫光，最多展示最近 3 条，完整记录留在会话轨迹。 */
export function AgentPlanToolActivity({
  tools,
  resolveIcon,
}: {
  tools: readonly AgentToolCall[]
  resolveIcon: (name: string) => LucideIcon
}) {
  const visibleTools = tools.slice(-MAX_PLAN_TOOL_ITEMS)
  return (
    <ul
      className="mt-0.5 flex flex-col gap-[3px]"
      aria-label="工具调用"
      role="list"
    >
      {visibleTools.map((tool) => {
        const Icon = resolveIcon(tool.name)
        const running = isActiveTool(tool)
        const label = running
          ? activeToolTitle(tool)
          : tool.state === "approval-requested"
            ? `待确认${tool.title}`
            : tool.corrected
              ? `${tool.title}已纠正`
              : tool.state === "output-error"
                ? `${tool.title}失败`
                : tool.state === "output-denied"
                  ? `${tool.title}未完成`
                  : `已完成${tool.title}`
        return (
          <li
            key={tool.id}
            className="flex min-w-0 items-center gap-1.5 text-xs leading-[1.4] text-muted-foreground"
          >
            <Icon aria-hidden="true" className="size-3 shrink-0" />
            <span className="shrink-0">
              {running ? <ArcTextShimmer>{label}</ArcTextShimmer> : label}
            </span>
            {tool.detail && (
              <span className="min-w-0 truncate">· {tool.detail}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** 汇总本组工具调用的实时状态文案，供折叠工具组头部展示。 */
export const getToolGroupActivity = (tools: AgentToolCall[]) => {
  const running = tools.find(isActiveTool)
  if (running) {
    return running.detail
      ? `${activeToolTitle(running)} · ${running.detail}`
      : activeToolTitle(running)
  }
  const pending = tools.find((tool) => tool.state === "approval-requested")
  if (pending) {
    return pending.detail
      ? `待确认${pending.title} · ${pending.detail}`
      : `待确认${pending.title}`
  }
  const last = tools[tools.length - 1]
  if (last) {
    return last.detail
      ? `已完成${last.title} · ${last.detail}`
      : `已完成${last.title}`
  }
  return "正在执行"
}

/** Keep the original error receipt inspectable after a verified correction. */
function ToolStatusMark({
  state,
  jobStatus,
  corrected,
}: {
  state: ToolPart["state"]
  jobStatus?: JobStatus
  corrected?: boolean
}) {
  if (corrected) return <span className={styles.toolStatusText}>已纠正</span>
  if (jobStatus && jobStatus !== JOB_STATUS.COMPLETED)
    return (
      <span className={styles.toolStatusText}>
        {JOB_STATUS_LABEL[jobStatus]}
      </span>
    )
  if (state === "input-streaming" || state === "input-available") {
    return <span className={styles.liveRing} aria-label="运行中" />
  }
  if (state === "output-available") {
    return (
      <CheckIcon
        aria-label="已完成"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
    )
  }
  if (state === "approval-requested") {
    return (
      <span className={`${styles.toolStatusText} ${styles.toolStatusWarn}`}>
        待确认
      </span>
    )
  }
  if (state === "output-error") {
    return (
      <span
        className={`inline-flex items-center gap-1 ${styles.toolStatusText} ${styles.toolStatusError}`}
      >
        <AlertCircleIcon aria-hidden="true" className="size-3" />
        失败
      </span>
    )
  }
  if (state === "output-denied") {
    return (
      <span
        className={`inline-flex items-center gap-1 ${styles.toolStatusText}`}
      >
        <BanIcon aria-hidden="true" className="size-3" />
        未完成
      </span>
    )
  }
  return null
}

/** 汇总同一批次工具调用的单行摘要。 */
function formatBatchSummary(tools: AgentToolCall[]): string {
  const running = tools.find(isActiveTool)
  if (running) {
    return getToolGroupActivity(tools)
  }
  const finished = tools.filter((tool) => tool.state === "output-available")
  const hasFiles = finished.some(
    (t) =>
      t.name === WORKSPACE_TOOL_NAME.READ ||
      t.name === WORKSPACE_TOOL_NAME.READ_IMAGE ||
      t.name === WORKSPACE_TOOL_NAME.SEARCH ||
      t.name === WORKSPACE_TOOL_NAME.LIST_FILES ||
      t.name === WORKSPACE_TOOL_NAME.READ_FILE ||
      t.name === WORKSPACE_TOOL_NAME.OFFICE_PARSE
  )
  const hasWrites = finished.some(
    (t) =>
      t.name === WORKSPACE_TOOL_NAME.APPLY_PATCH ||
      t.name === WORKSPACE_TOOL_NAME.WRITE_FILE ||
      t.name === WORKSPACE_TOOL_NAME.EDIT_FILE ||
      t.name === WORKSPACE_TOOL_NAME.DELETE_FILE
  )
  const cmdCount = finished.filter(
    (t) => t.name === WORKSPACE_TOOL_NAME.RUN_COMMAND
  ).length
  const parts: string[] = []
  if (hasFiles) parts.push("查看了文件")
  if (hasWrites) parts.push("修改了文件")
  if (cmdCount === 1) parts.push("运行了命令")
  else if (cmdCount > 1) parts.push(`运行了 ${cmdCount} 条命令`)
  if (parts.length > 0) return `已${parts.join("并")}`
  return tools.length === 1
    ? tools[0].title
    : `已执行 ${tools.length} 个工具调用`
}

/** 普通工具展开 JSON 入参与出参，命令工具保留终端；文件预览与 diff 仍可查看。 */
export function AgentToolCallRow({
  tool,
  icon: Icon = WrenchIcon,
  onPreview,
}: {
  tool: AgentToolCall
  icon?: LucideIcon
  onPreview: (reference: AgentReference) => void
}) {
  const reduced = Boolean(useReducedMotion())
  const isRunning = isActiveTool(tool)
  const isShellTool =
    tool.name === WORKSPACE_TOOL_NAME.RUN_COMMAND || Boolean(tool.command)
  const isWriteTool = tool.name === WORKSPACE_TOOL_NAME.WRITE_FILE
  const [open, setOpen] = useState(
    (tool.state === "output-error" && !tool.corrected) ||
      (isShellTool && isRunning)
  )

  const file = tool.readFile
  const fileName = file?.name ?? tool.fileChange?.newFile.name
  const result = (
    <AgentToolResult argsJson={tool.argsJson} output={tool.output}>
      {file && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() =>
            onPreview({
              id: `${tool.id}:${file.name}`,
              kind: "file",
              name: file.partial ? `${file.name}（读取片段）` : file.name,
              content: file.content,
            })
          }
        >
          <ExternalLinkIcon aria-hidden="true" />
          {file.partial ? "查看读取片段" : "打开文件"}
        </Button>
      )}
    </AgentToolResult>
  )

  return (
    <div className={styles.toolItem}>
      <button
        type="button"
        className={styles.toolRow}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {fileName ? (
          <FileTypeIcon file={{ name: fileName, type: "" }} size="mini" />
        ) : (
          <Icon
            className="size-3.5 shrink-0"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )}
        {isShellTool && tool.detail ? (
          <span className={`${styles.toolDetail} font-mono text-xs`}>
            {isRunning ? (
              <ArcTextShimmer>{tool.detail}</ArcTextShimmer>
            ) : (
              tool.detail
            )}
          </span>
        ) : (
          <>
            <span className={styles.toolTitle}>
              {isRunning ? (
                <ArcTextShimmer>{activeToolTitle(tool)}</ArcTextShimmer>
              ) : (
                tool.title
              )}
            </span>
            {tool.detail && (
              <span className={styles.toolDetail}>{tool.detail}</span>
            )}
          </>
        )}
        <span className={styles.toolRowMeta}>
          <ToolStatusMark
            state={tool.state}
            jobStatus={tool.jobStatus}
            corrected={tool.corrected}
          />
          <ChevronDownIcon
            aria-hidden="true"
            className={styles.chevron}
            data-open={open ? "true" : undefined}
          />
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="tool-body"
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    height: 0,
                    transition: { duration: motionTokens.duration.exit },
                  }
            }
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            style={{ overflow: "hidden" }}
          >
            {isShellTool ? (
              <AgentShellOutput
                command={tool.command ?? tool.detail}
                output={tool.output?.summary}
                jobStatus={tool.jobStatus}
                state={tool.state}
              />
            ) : (
              <div className="my-1.5 flex min-w-0 flex-col gap-2">
                {tool.fileChange ? (
                  <AgentFilePreview
                    {...tool.fileChange}
                    onOpenFile={(file) =>
                      onPreview({
                        id: `file:${file.name}`,
                        kind: "file",
                        name: file.name,
                        content: file.contents,
                      })
                    }
                  />
                ) : isWriteTool ? null : (
                  result
                )}
                {tool.corrected ? (
                  <p role="status" className="text-xs text-muted-foreground">
                    此次请求未执行。加载参数后，相同操作已调用成功。
                  </p>
                ) : (
                  tool.state === "output-error" && (
                    <p role="alert" className="text-xs text-destructive">
                      {(isWriteTool && tool.output?.summary) ||
                        tool.error ||
                        "工具调用失败，请稍后重试。"}
                    </p>
                  )
                )}
                {tool.state === "output-denied" && (
                  <p className="text-xs text-muted-foreground">
                    本次调用未完成。
                  </p>
                )}
                {isRunning && (
                  <div
                    role="status"
                    className="flex flex-col gap-2 text-xs text-muted-foreground"
                  >
                    <ArcTextShimmer>{`${activeToolTitle(tool)}…`}</ArcTextShimmer>
                    <Skeleton className="h-4 w-3/4 motion-reduce:animate-none" />
                  </div>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

type ProcessSegment =
  | { kind: "text"; id: string; text: string }
  | { kind: "tools"; id: string; tools: AgentToolCall[] }

/** 将连续的工具调用合并到同一条左侧细轨道内，中间文本保持与正文一致的左对齐排版。 */
function groupProcessSegments(items: AgentProcessItem[]): ProcessSegment[] {
  const segments: ProcessSegment[] = []
  for (const item of items) {
    if (item.kind === "text") {
      segments.push({ kind: "text", id: item.id, text: item.text })
      continue
    }
    const prev = segments[segments.length - 1]
    if (prev?.kind === "tools") {
      prev.tools.push(item.tool)
    } else {
      segments.push({
        kind: "tools",
        id: `tools-${item.tool.id}`,
        tools: [item.tool],
      })
    }
  }
  return segments
}

/** 单个连续工具批次：活跃或含失败项时默认展开，完成并进入后续步骤后自动收起为安静的一行摘要。 */
function AgentToolBatch({
  tools,
  isLatest,
  icon: Icon = WrenchIcon,
  resolveIcon,
  onPreview,
}: {
  tools: AgentToolCall[]
  isLatest: boolean
  icon?: LucideIcon
  resolveIcon: (name: string) => LucideIcon
  onPreview: (reference: AgentReference) => void
}) {
  const reduced = Boolean(useReducedMotion())
  const hasRunning = tools.some(
    (t) => isActiveTool(t) || t.state === "approval-requested"
  )
  const hasError = tools.some((t) => t.state === "output-error" && !t.corrected)
  const [open, setOpen] = useState(hasRunning || hasError)
  const wasActiveRef = useRef(hasRunning || isLatest)

  // 当该批次全部完成且对话已推进到后续批次/正文时，自动折叠为紧凑单行摘要，避免界面堆满命令行。
  useEffect(() => {
    if (!hasRunning && !hasError && !isLatest && wasActiveRef.current) {
      setOpen(false)
    }
    wasActiveRef.current = hasRunning || isLatest
  }, [hasRunning, hasError, isLatest])

  const summary = formatBatchSummary(tools)

  return (
    <div className={styles.toolBatch}>
      <button
        type="button"
        className={styles.toolBatchTrigger}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {hasRunning ? (
          <span className={styles.liveRing} aria-hidden="true" />
        ) : hasError ? (
          <AlertCircleIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-destructive"
          />
        ) : (
          <Icon
            aria-hidden="true"
            className="size-3.5 shrink-0 opacity-75"
            strokeWidth={1.75}
          />
        )}
        <span className={styles.inlineTitle}>
          {hasRunning ? <ArcTextShimmer>{summary}</ArcTextShimmer> : summary}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={styles.chevron}
          data-open={open ? "true" : undefined}
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="batch-body"
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    height: 0,
                    transition: { duration: motionTokens.duration.exit },
                  }
            }
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            style={{ overflow: "hidden" }}
          >
            <div className={styles.traceRail}>
              {tools.map((tool) => (
                <AgentToolCallRow
                  key={tool.id}
                  tool={tool}
                  icon={resolveIcon(tool.name)}
                  onPreview={onPreview}
                />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Summarize published uploads separately from corrections, pending steps and unrelated failures. */
function summarizeToolCalls(tools: AgentToolCall[]) {
  const failures = tools.filter(
    (t) => t.state === "output-error" && !t.corrected
  )
  const corrected = tools.filter((t) => t.corrected).length
  const unfinished = tools.filter((t) => t.state === "output-denied").length
  const uploads = tools.filter((t) => t.uploadCompleted).length
  const failedMode = failures.length === 1 ? failures[0].appMode : undefined
  let failure = failures.length ? `${failures.length} 项失败` : ""
  if (failedMode === APP_TOOL.ASSET_DETAIL_MODE) failure = "详情查询失败"
  if (failedMode === APP_TOOL.ASSET_UPLOAD_MODE)
    failure = uploads ? "另有 1 次上传失败" : "上传失败"
  const outcome = [
    corrected ? `已纠正 ${corrected} 次` : "",
    failure,
    unfinished ? `${unfinished} 项未完成` : "",
  ]
    .filter(Boolean)
    .join("，")
  const summary =
    uploads === 1
      ? "已上传到资产库"
      : uploads > 1
        ? `上传成功 ${uploads} 次`
        : `调用了 ${tools.length} 个工具`
  return {
    text: outcome ? `${summary}（${outcome}）` : summary,
    hasError: failures.length > 0 || unfinished > 0,
    detailWarning:
      uploads > 0 && failedMode === APP_TOOL.ASSET_DETAIL_MODE && !unfinished,
  }
}

/** 按时间顺序展示工具活动，结束后保留上传、纠错和未解决的异常摘要。 */
export function AgentToolCallGroup({
  items,
  isRunning,
  durationMs,
  startedAtMs,
  resolveIcon,
  onPreview,
}: {
  items: AgentProcessItem[]
  isRunning: boolean
  durationMs?: number
  startedAtMs?: number
  resolveIcon: (name: string) => LucideIcon
  onPreview: (reference: AgentReference) => void
}) {
  const reduced = Boolean(useReducedMotion())
  const [open, setOpen] = useState(isRunning)
  const wasRunningRef = useRef(isRunning)
  // Resumed runs have a server start timestamp, so elapsed time needs the same wall clock.
  const [elapsedMs, setElapsedMs] = useState(() =>
    isRunning && startedAtMs ? Math.max(0, Date.now() - startedAtMs) : 0
  )

  // 运行结束时自动折叠过程轨迹，让最终回复成为视觉焦点；历史消息默认保持折叠。
  useEffect(() => {
    if (wasRunningRef.current && !isRunning) {
      setOpen(false)
    }
    wasRunningRef.current = isRunning
  }, [isRunning])

  // 运行期间按 250ms 刷新实时耗时，结束后立即停止定时器。
  useEffect(() => {
    if (!isRunning || !startedAtMs) return
    /** 与服务端开始时间使用同一时钟，恢复会话后仍展示整轮耗时。 */
    const update = () => setElapsedMs(Math.max(0, Date.now() - startedAtMs))
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [isRunning, startedAtMs])

  if (items.length === 0) return null

  const tools = items
    .filter(
      (item): item is Extract<AgentProcessItem, { kind: "tool" }> =>
        item.kind === "tool"
    )
    .map((item) => item.tool)
  const completedSummary = summarizeToolCalls(tools)
  const displayDurationMs = isRunning
    ? elapsedMs
    : typeof durationMs === "number" && durationMs > 0
      ? durationMs
      : elapsedMs > 0
        ? elapsedMs
        : undefined

  const hasActiveTool = tools.some(
    (t) => isActiveTool(t) || t.state === "approval-requested"
  )
  const runningSummary = hasActiveTool
    ? getToolGroupActivity(tools)
    : "正在生成下一步…"

  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <button
        type="button"
        className={styles.inlineTrigger}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {isRunning ? (
          <span className={styles.liveRing} aria-hidden="true" />
        ) : completedSummary.hasError ? (
          <AlertCircleIcon
            aria-hidden="true"
            className={`size-3.5 shrink-0 ${completedSummary.detailWarning ? "text-muted-foreground" : "text-destructive"}`}
          />
        ) : (
          <CheckIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
        <span className={styles.inlineTitle} aria-live="polite">
          {isRunning ? (
            <ArcTextShimmer>{runningSummary}</ArcTextShimmer>
          ) : (
            completedSummary.text
          )}
        </span>
        {displayDurationMs !== undefined && (
          <>
            <span className={styles.metaDot} aria-hidden="true">
              ·
            </span>
            <span className={styles.statusDuration}>
              {isRunning
                ? formatRunDuration(displayDurationMs)
                : `用时 ${formatRunDuration(displayDurationMs)}`}
            </span>
          </>
        )}
        <ChevronDownIcon
          aria-hidden="true"
          className={styles.chevron}
          data-open={open ? "true" : undefined}
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="tool-group-body"
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    height: 0,
                    transition: { duration: motionTokens.duration.exit },
                  }
            }
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            style={{ overflow: "hidden" }}
          >
            <div className={styles.traceTimeline}>
              {(() => {
                const segments = groupProcessSegments(items)
                return segments.map((segment, index) =>
                  segment.kind === "text" ? (
                    <div key={segment.id} className={styles.traceThought}>
                      <AgentMarkdown mode="static">
                        {segment.text}
                      </AgentMarkdown>
                    </div>
                  ) : (
                    <AgentToolBatch
                      key={segment.id}
                      tools={segment.tools}
                      isLatest={isRunning && index === segments.length - 1}
                      icon={resolveIcon(segment.tools[0]?.name ?? "tool")}
                      resolveIcon={resolveIcon}
                      onPreview={onPreview}
                    />
                  )
                )
              })()}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
