import { useEffect, useRef, useState } from "react"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { ArcTextShimmer } from "@/components/arc/text-shimmer/text-shimmer"
import type { ToolPart } from "@/components/ai-elements/tool"
import type { ChatMessagePart, ChatPlanStep } from "../../api/chat-api"
import type { AgentReference, AgentToolCall } from "../../model/agent-state"
import { AgentFilePreview } from "../preview/agent-file-preview"
import { AgentMarkdown } from "./agent-markdown"
import { AgentShellOutput } from "./agent-shell-output"
import { AgentToolResult } from "./agent-tool-result"
import styles from "../../styles/agent-chat.module.css"

const TOOL_TITLES: Record<string, string> = {
  list_files: "列出目录",
  read_file: "读取文件",
  write_file: "写入文件",
  run_command: "执行命令",
  office_parse: "解析文档",
}

function parseToolCommand(argsJson?: string): string | undefined {
  if (!argsJson) return undefined
  try {
    const parsed = JSON.parse(argsJson) as Record<string, unknown>
    if (typeof parsed.command !== "string") return undefined
    const trimmed = parsed.command.trim()
    return trimmed || undefined
  } catch {
    return undefined
  }
}

function parseToolDetail(argsJson?: string): string | undefined {
  if (!argsJson) return undefined
  try {
    const parsed = JSON.parse(argsJson) as Record<string, unknown>
    const raw =
      typeof parsed.command === "string"
        ? parsed.command
        : typeof parsed.path === "string"
          ? parsed.path
          : ""
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    return trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed
  } catch {
    return undefined
  }
}

function normalizeToolFilePath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "")
}

function parseFilePathArg(argsJson?: string): string | undefined {
  if (!argsJson) return undefined
  try {
    const parsed = JSON.parse(argsJson) as Record<string, unknown>
    if (typeof parsed.path !== "string") return undefined
    const normalized = normalizeToolFilePath(parsed.path)
    return normalized || undefined
  } catch {
    return undefined
  }
}

function parseWriteFileArgs(
  argsJson?: string
): { path: string; content: string } | undefined {
  if (!argsJson) return undefined
  try {
    const parsed = JSON.parse(argsJson) as Record<string, unknown>
    if (typeof parsed.path !== "string" || typeof parsed.content !== "string") {
      return undefined
    }
    const normalized = normalizeToolFilePath(parsed.path)
    if (!normalized) return undefined
    return { path: normalized, content: parsed.content }
  } catch {
    return undefined
  }
}

/** 对话过程和计划子活动共用同一工具名称、参数摘要和执行状态；同时按时间顺序还原文件读取预览与写入 diff。 */
export function projectToolCall(
  part: ChatMessagePart,
  knownFiles?: Map<string, string>
): AgentToolCall | undefined {
  if (part.type !== "tool_call" || !part.toolCallId) return undefined
  const name = part.toolName ?? "tool"
  const states = {
    preparing: "input-streaming",
    running: "input-available",
    completed: "output-available",
    error: "output-error",
    interrupted: "output-denied",
  } as const
  const status = part.status ?? "completed"
  const isSuccess = status === "completed" && !part.isError

  let readFile: AgentToolCall["readFile"]
  let fileChange: AgentToolCall["fileChange"]

  if (name === "read_file" && isSuccess && typeof part.output === "string") {
    const filePath = parseFilePathArg(part.argsJson)
    if (filePath) {
      knownFiles?.set(filePath, part.output)
      readFile = { name: filePath, content: part.output }
    }
  } else if (name === "write_file") {
    const writeArgs = parseWriteFileArgs(part.argsJson)
    if (writeArgs) {
      const previousContent = knownFiles?.get(writeArgs.path) ?? ""
      fileChange = {
        oldFile: { name: writeArgs.path, contents: previousContent },
        newFile: { name: writeArgs.path, contents: writeArgs.content },
      }
      if (isSuccess) {
        knownFiles?.set(writeArgs.path, writeArgs.content)
      }
    }
  }

  return {
    id: part.toolCallId,
    name,
    title: TOOL_TITLES[name] ?? name,
    detail: parseToolDetail(part.argsJson),
    argsJson: part.argsJson,
    command:
      name === "run_command" ? parseToolCommand(part.argsJson) : undefined,
    state: states[status === "completed" && part.isError ? "error" : status],
    output: part.output !== undefined ? { summary: part.output } : undefined,
    readFile,
    fileChange,
  }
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
  knownFiles?: Map<string, string>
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

  for (let i = 0; i <= lastToolIdx; i++) {
    const part = parts[i]
    if (part.type === "text") {
      const trimmed = (part.text ?? "").trim()
      if (trimmed) {
        processItems.push({ kind: "text", id: `thought-${i}`, text: trimmed })
      }
      continue
    }
    const tool = projectToolCall(part, knownFiles)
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
  approvalToolId?: string
): Map<number, AgentToolCall[]> {
  const groups = new Map<number, AgentToolCall[]>()
  const activeStepNumber =
    steps.findIndex((step) => step.status === "in_progress") + 1
  const failedStepNumber =
    steps.findIndex((step) => step.status === "failed") + 1
  let lastStep = 0

  for (const part of parts) {
    if (part.type !== "tool_call") continue
    const tool = projectToolCall(part)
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

function ToolStatusMark({ state }: { state: ToolPart["state"] }) {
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
      t.name === "list_files" ||
      t.name === "read_file" ||
      t.name === "office_parse"
  )
  const hasWrites = finished.some((t) => t.name === "write_file")
  const cmdCount = finished.filter((t) => t.name === "run_command").length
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
  const isShellTool = tool.name === "run_command" || Boolean(tool.command)
  const [open, setOpen] = useState(
    tool.state === "output-error" || (isShellTool && isRunning)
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
              name: file.name,
              content: file.content,
            })
          }
        >
          <ExternalLinkIcon aria-hidden="true" />
          打开文件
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
          <ToolStatusMark state={tool.state} />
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
                state={tool.state}
              />
            ) : (
              <div className="my-1.5 flex min-w-0 flex-col gap-2">
                {tool.fileChange ? (
                  <Tabs defaultValue={false}>
                    <TabsList variant="line">
                      <TabsTrigger value={false}>JSON</TabsTrigger>
                      <TabsTrigger value={true}>文件差异</TabsTrigger>
                    </TabsList>
                    <TabsContent
                      value={false}
                      className="min-w-0 animate-in duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in motion-reduce:animate-none"
                    >
                      {result}
                    </TabsContent>
                    <TabsContent
                      value={true}
                      className="min-w-0 animate-in duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in motion-reduce:animate-none"
                    >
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
                    </TabsContent>
                  </Tabs>
                ) : (
                  result
                )}
                {tool.state === "output-error" && (
                  <p role="alert" className="text-xs text-destructive">
                    工具调用失败，请稍后重试。
                  </p>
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
  const hasError = tools.some((t) => t.state === "output-error")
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

/** 可折叠执行过程组：按时间顺序交错展示中间思考/说明与工具调用，运行中折叠动态展示当前步骤与耗时，完成后自动收敛。 */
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
  const errorCount = tools.filter((t) => t.state === "output-error").length
  const unfinishedCount = tools.filter(
    (t) => t.state === "output-denied"
  ).length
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
  const outcome = [
    errorCount ? `${errorCount} 项失败` : "",
    unfinishedCount ? `${unfinishedCount} 项未完成` : "",
  ]
    .filter(Boolean)
    .join("，")
  const completedSummary = `调用了 ${tools.length} 个工具${outcome ? `（${outcome}）` : ""}`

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
        ) : errorCount || unfinishedCount ? (
          <AlertCircleIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-destructive"
          />
        ) : (
          <CheckIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
        <span className={styles.inlineTitle}>
          {isRunning ? (
            <ArcTextShimmer>{runningSummary}</ArcTextShimmer>
          ) : (
            completedSummary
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
