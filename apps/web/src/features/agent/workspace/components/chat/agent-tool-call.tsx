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
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { ArcTextShimmer } from "@/components/arc/text-shimmer/text-shimmer"
import { MessageResponse } from "@/components/ai-elements/message"
import type { ToolPart } from "@/components/ai-elements/tool"
import type { ChatMessagePart } from "../../api/chat-api"
import type { AgentReference, AgentToolCall } from "../../model/agent-state"
import { AgentFilePreview } from "../preview/agent-file-preview"
import { AgentShellOutput } from "./agent-shell-output"
import { AgentToolResult } from "./agent-tool-result"
import styles from "../../styles/agent-chat.module.css"

const TOOL_TITLES: Record<string, string> = {
  list_files: "列出目录",
  read_file: "读取文件",
  write_file: "写入文件",
  run_command: "执行命令",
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

/** 过程轨迹中的有序节点：保留模型中间说明文本与工具调用的真实时间交错顺序。 */
export type AgentProcessItem =
  | { kind: "text"; id: string; text: string }
  | { kind: "tool"; tool: AgentToolCall }

/** 将单条助手消息的有序 parts 拆分为“可折叠的过程轨迹（截至最后一个工具调用）”与“下方正文”。
 * 过程内的中间文本与下方正文保持完全一致的左对齐正文样式，因此流式输出最终回复时直接呈现为正常正文，
 * 若中途继续触发新工具也不会产生位置或字色跳变；运行结束后过程区自动折叠，仅保留最终正文。
 */
export function partitionMessageTimeline(parts: ChatMessagePart[]): {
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
    if (part.type === "tool_call" && part.toolCallId) {
      const toolName = part.toolName ?? "tool"
      const state: ToolPart["state"] =
        part.status === "running"
          ? "input-available"
          : part.status === "error" || part.isError
            ? "output-error"
            : "output-available"
      processItems.push({
        kind: "tool",
        tool: {
          id: part.toolCallId,
          name: toolName,
          title: TOOL_TITLES[toolName] ?? toolName,
          detail: parseToolDetail(part.argsJson),
          command:
            toolName === "run_command"
              ? parseToolCommand(part.argsJson)
              : undefined,
          state,
          output: part.output ? { summary: part.output } : undefined,
        },
      })
    }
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

/** 汇总本组工具调用的实时状态文案，供折叠工具组头部展示。 */
export const getToolGroupActivity = (tools: AgentToolCall[]) => {
  const running = tools.find((tool) => tool.state === "input-available")
  if (running) {
    return running.detail
      ? `正在${running.title} · ${running.detail}`
      : `正在${running.title}`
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
  if (state === "input-available") {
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
      <span className={`inline-flex items-center gap-1 ${styles.toolStatusText}`}>
        <BanIcon aria-hidden="true" className="size-3" />
        已取消
      </span>
    )
  }
  return null
}

/** 汇总同一批次工具调用的单行摘要。 */
function formatBatchSummary(tools: AgentToolCall[]): string {
  const running = tools.find((tool) => tool.state === "input-available")
  if (running) {
    return running.detail
      ? `正在${running.title} · ${running.detail}`
      : `正在${running.title}`
  }
  const hasFiles = tools.some(
    (t) => t.name === "list_files" || t.name === "read_file"
  )
  const hasWrites = tools.some((t) => t.name === "write_file")
  const cmdCount = tools.filter((t) => t.name === "run_command").length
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

/** 轻量无框 ToolCall 行：单行紧凑展示，按需点击展开工具结果或文件 diff。 */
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
  const isRunning = tool.state === "input-available"
  const isShellTool = tool.name === "run_command" || Boolean(tool.command)
  const [open, setOpen] = useState(
    tool.state === "output-error" || (isShellTool && isRunning)
  )

  if (tool.readFile) {
    const file = tool.readFile
    return (
      <div className={styles.toolItem}>
        <button
          type="button"
          className={styles.toolRow}
          onClick={() =>
            onPreview({
              id: `${tool.id}:${file.name}`,
              kind: "file",
              name: file.name,
              content: file.content,
            })
          }
        >
          <Icon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className={styles.toolTitle}>
            {isRunning ? <ArcTextShimmer>正在读取</ArcTextShimmer> : "读取"}
          </span>
          {tool.detail && (
            <span className={styles.toolDetail}>{tool.detail}</span>
          )}
          <span className={styles.toolRowMeta}>
            <ToolStatusMark state={tool.state} />
            <ExternalLinkIcon
              aria-hidden="true"
              className="size-3 shrink-0 opacity-60"
            />
          </span>
        </button>
      </div>
    )
  }

  return (
    <div className={styles.toolItem}>
      <button
        type="button"
        className={styles.toolRow}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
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
                <ArcTextShimmer>{`正在${tool.title}`}</ArcTextShimmer>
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
              <div className={styles.toolDetailPanel}>
                {tool.fileChange ? (
                  <AgentFilePreview {...tool.fileChange} />
                ) : (tool.state === "output-available" ||
                    tool.state === "approval-requested") &&
                  tool.output ? (
                  <AgentToolResult output={tool.output} />
                ) : tool.state === "output-error" ? (
                  tool.output ? (
                    <div role="alert" className="flex flex-col gap-1">
                      <AgentToolResult output={tool.output} />
                    </div>
                  ) : (
                    <p role="alert" className="text-destructive">
                      工具调用失败，请稍后重试。
                    </p>
                  )
                ) : tool.state === "input-streaming" ? (
                  <p>等待前序步骤完成…</p>
                ) : tool.state === "output-denied" ? (
                  <p>本次操作已取消。</p>
                ) : null}
                {isRunning && (
                  <div role="status" className="flex flex-col gap-2">
                    <ArcTextShimmer>{`正在${tool.title}…`}</ArcTextShimmer>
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
    (t) => t.state === "input-available" || t.state === "approval-requested"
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
    .filter((item): item is Extract<AgentProcessItem, { kind: "tool" }> => item.kind === "tool")
    .map((item) => item.tool)
  const errorCount = tools.filter((t) => t.state === "output-error").length
  const displayDurationMs = isRunning
    ? elapsedMs
    : typeof durationMs === "number" && durationMs > 0
      ? durationMs
      : elapsedMs > 0
        ? elapsedMs
        : undefined

  const lastItem = items[items.length - 1]
  const hasActiveTool = tools.some(
    (t) => t.state === "input-available" || t.state === "approval-requested"
  )
  const runningSummary =
    !hasActiveTool && lastItem?.kind === "text"
      ? "正在思考并生成回复…"
      : getToolGroupActivity(tools)
  const completedSummary =
    errorCount > 0
      ? `已完成 ${tools.length} 个步骤（${errorCount} 项失败）`
      : `已完成 ${tools.length} 个步骤`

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
        ) : errorCount > 0 ? (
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
            open ? (
              `执行中 · 第 ${tools.length} 步`
            ) : (
              <ArcTextShimmer>{runningSummary}</ArcTextShimmer>
            )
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
                      <MessageResponse mode="static">
                        {segment.text}
                      </MessageResponse>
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
