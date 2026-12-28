import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { ScrollArea as scroll_area_primitive } from "@base-ui/react/scroll-area"
import { RuleFilters } from "@workbench/rules-react"
import { useRuleQuery } from "@workbench/rules-react/editor"
import { createFilterQuery } from "@workbench/rules-react/query"
import { cn } from "cn"
import {
  AlertCircleIcon,
  BotIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
  InfoIcon,
  MinusCircleIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  TerminalIcon,
  WrapTextIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react"
import { motion } from "motion/react"
import { toast } from "sonner"

import { Badge, type BadgeProps } from "@/components/reui/badge"
import { InspectorDock } from "@/components/shared/inspector-dock"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { Button } from "@/components/ui/button"
import { Card, CardHeader } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { chatApi } from "@/features/agent/workspace/api/chat-api"
import { useAgentWorkspace } from "@/features/agent/workspace/hooks/agent-provider"
import { formatDateTime } from "@/lib/format-date-time"
import { subAppsApi } from "../api/subapps-api"
import {
  compileLogFilter,
  logFilterFields,
  logRuleEditor,
} from "../model/log-filters"
import { DEPLOYMENT_STATUS_META, STEP_LABEL, stripAnsi } from "../model/format"
import {
  LOG_SOURCE,
  SOURCE_LABEL,
  logText,
  consoleText,
  diagnosticText,
  logTime,
  mergeLogs,
  type HealthEpisode,
  type LogEntry,
} from "../model/logs"
import {
  EVENT_KIND,
  LOG_STREAM,
  STEP_STATUS,
  VERSION_TAB,
} from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { RegionError } from "./region-error"

const DETAIL_REVEAL = {
  duration: 0.2,
  ease: [0.22, 1, 0.36, 1] as const,
}

const SCOPE_OPTIONS = [
  { value: LOG_SOURCE.ALL, label: "全部" },
  { value: LOG_SOURCE.APP, label: "应用输出" },
  { value: LOG_SOURCE.PLATFORM, label: "平台记录" },
] as const

type LogScope = (typeof SCOPE_OPTIONS)[number]["value"]

const EPISODE_PREVIEW_LIMIT = 5

// 日期与详情栏共用最小高度，避免工具按钮将右侧分隔线推低。
const LOG_HEADER_CLASS =
  "flex min-h-9 shrink-0 items-center justify-between gap-2 border-b px-4"

/** 普通日志用描边标签，仅对异常、恢复和部署事件标色。 */
function sourceBadgeVariant(entry: LogEntry): BadgeProps["variant"] {
  if (entry.recovered) return "success-light"
  if (entry.issue) return "destructive-light"
  if (entry.source === EVENT_KIND.DEPLOY) return "info-light"
  return "outline"
}

/** 返回时间线行首状态圆点的语义颜色。 */
function statusDotClass(entry: LogEntry): string {
  if (entry.recovered) return "bg-success"
  if (entry.issue) return "bg-destructive"
  if (entry.source === EVENT_KIND.DEPLOY) return "bg-info"
  return "bg-muted-foreground/35"
}

/** 高亮搜索命中的文本片段，保持纯文本渲染。 */
function HighlightText({ text, keyword }: { text: string; keyword: string }) {
  if (!keyword) return text
  const lower = text.toLowerCase()
  const parts: ReactNode[] = []
  let cursor = 0
  let match = lower.indexOf(keyword, cursor)
  while (match !== -1) {
    if (match > cursor) parts.push(text.slice(cursor, match))
    parts.push(
      <mark
        key={match}
        className="rounded-xs bg-warning/25 px-0.5 text-foreground"
      >
        {text.slice(match, match + keyword.length)}
      </mark>
    )
    cursor = match + keyword.length
    match = lower.indexOf(keyword, cursor)
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return <>{parts}</>
}

/** 格式化日分组标题，如 "2026/12/20" -> "12月20日"。 */
function formatDayHeading(dayKey: string): string {
  const parts = dayKey.split("/")
  if (parts.length !== 3) return dayKey
  return `${Number(parts[1])}月${Number(parts[2])}日`
}

/** 复制一条日志的脱敏正文并给出反馈。 */
async function copyLogEntry(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success("已复制日志")
    return true
  } catch {
    toast.error("无法写入剪贴板，请选择正文复制")
    return false
  }
}

/** 保持最近五次检查的位置，仅在预览下方展开更早的异常与恢复记录。 */
function HealthEpisodeList({ episodes }: { episodes: HealthEpisode[] }) {
  const listId = useId()
  const [expanded, setExpanded] = useState(false)
  const rows = episodes.map((ep, index) => {
    const failStamp = formatDateTime(ep.failedAt)
    const recoverStamp = formatDateTime(ep.recoveredAt)
    return (
      <li
        key={`${ep.failedAt}-${index}`}
        className="flex flex-col gap-1.5 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-muted-foreground tabular-nums">
            {failStamp.slice(5, 10)}
          </span>
          <Badge variant="secondary">持续 {ep.duration}</Badge>
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex items-start gap-2">
            <span
              aria-hidden="true"
              className="mt-1.5 size-1.5 shrink-0 rounded-full bg-destructive"
            />
            <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
              {failStamp.slice(11)}
            </span>
            <span className="min-w-0 flex-1 text-foreground">
              {ep.failedMessage}
            </span>
          </div>
          <div className="flex items-start gap-2">
            <span
              aria-hidden="true"
              className="mt-1.5 size-1.5 shrink-0 rounded-full bg-success"
            />
            <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
              {recoverStamp.slice(11)}
            </span>
            <span className="min-w-0 flex-1 text-muted-foreground">
              {ep.recoveredMessage}
            </span>
          </div>
        </div>
      </li>
    )
  })

  return (
    <section className="flex flex-col gap-3 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          异常与恢复记录
          <span className="font-normal tabular-nums">{episodes.length} 次</span>
        </h3>
        {episodes.length > EPISODE_PREVIEW_LIMIT && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "收起" : "展开全部"}
            <ChevronDownIcon
              aria-hidden="true"
              data-icon="inline-end"
              className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-aria-expanded/button:rotate-180 motion-reduce:transition-none"
            />
          </Button>
        )}
      </div>
      <div className="border-s border-border pl-3.5">
        <ol className="flex flex-col gap-3">
          {rows.slice(0, EPISODE_PREVIEW_LIMIT)}
        </ol>
        {episodes.length > EPISODE_PREVIEW_LIMIT && (
          <div
            id={listId}
            inert={!expanded}
            className={cn(
              "grid transition-[grid-template-rows] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
            )}
          >
            {/* 间距随内容一起裁切，收起后不在预览下方留白。 */}
            <div className="min-h-0 overflow-hidden">
              <ol
                start={EPISODE_PREVIEW_LIMIT + 1}
                className="flex flex-col gap-3 pt-3"
              >
                {rows.slice(EPISODE_PREVIEW_LIMIT)}
              </ol>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/** 同一条记录在桌面侧栏和窄屏抽屉中展示完整正文、异常时间线及关联部署。 */
function LogDetail({
  entry,
  position,
  total,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
}: {
  entry: LogEntry
  position: number
  total: number
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  onClose: () => void
}) {
  const { app } = useAppContext()
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)
  const navigate = useNavigate()
  const { openSession, dispatch, selectedWorkspaceId } = useAgentWorkspace()
  const [opening, setOpening] = useState(false)
  const requestId = useRef("")
  const pending = useRef<AbortController | null>(null)
  const d = entry.deployment
  const output = consoleText(entry)
  useEffect(() => () => pending.current?.abort(), [])

  /** 创建独立会话，只填入草稿。原会话的未发送内容和默认工作区保持不变。 */
  async function openDiagnosticDraft() {
    const controller = new AbortController()
    pending.current = controller
    requestId.current ||= crypto.randomUUID()
    setOpening(true)
    try {
      const session = await chatApi.create(
        requestId.current,
        controller.signal,
        app.project?.workspaceId || selectedWorkspaceId
      )
      if (controller.signal.aborted) return
      openSession(session, "created")
      dispatch({
        type: "draft",
        id: session.id,
        value: diagnosticText(app, entry, true),
      })
      navigate("/agent/chat/" + session.id)
    } catch (error) {
      if (!controller.signal.aborted)
        toast.error(
          error instanceof Error ? error.message : "无法创建诊断会话，请重试"
        )
    } finally {
      if (!controller.signal.aborted) setOpening(false)
    }
  }
  const status = d && DEPLOYMENT_STATUS_META[d.status]
  const isStream =
    entry.source === LOG_STREAM.STDOUT || entry.source === LOG_STREAM.STDERR

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
    }
  }, [])

  /** 复制日志并短暂切换确认图标。 */
  async function handleCopy(diagnostic = false) {
    const ok = await copyLogEntry(
      diagnostic ? diagnosticText(app, entry) : logText(entry)
    )
    if (!ok) return
    setCopiedId(entry.id)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopiedId(null), 1500)
  }

  const copied = copiedId === entry.id

  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      <div className={LOG_HEADER_CLASS}>
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="font-medium">日志详情</h2>
          {position > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {position} / {total}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={!hasPrev}
                  aria-label="上一条日志"
                  onClick={onPrev}
                />
              }
            >
              <ChevronUpIcon aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>上一条</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={!hasNext}
                  aria-label="下一条日志"
                  onClick={onNext}
                />
              }
            >
              <ChevronDownIcon aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>下一条</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="复制日志"
                  onClick={() => void handleCopy()}
                />
              }
            >
              {copied ? (
                <CheckIcon aria-hidden="true" />
              ) : (
                <CopyIcon aria-hidden="true" />
              )}
            </TooltipTrigger>
            <TooltipContent>
              {copied ? "已复制" : "复制完整日志"}
            </TooltipContent>
          </Tooltip>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="关闭日志详情"
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      </div>
      <ScrollArea key={entry.id} className="scroll-fade-y min-h-0 flex-1">
        {/* 展开记录只改变内容高度，Content 会同步更新渐隐边缘和键盘焦点。 */}
        <scroll_area_primitive.Content
          render={
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={DETAIL_REVEAL}
            />
          }
          className="flex flex-col gap-4 p-4 wrap-anywhere"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={sourceBadgeVariant(entry)}>
              {SOURCE_LABEL[entry.source]}
            </Badge>
            <time
              dateTime={entry.at}
              className="font-mono text-xs text-muted-foreground tabular-nums"
            >
              {logTime(entry)}
            </time>
          </div>

          <div className="flex flex-col gap-2">
            {isStream ? (
              <pre className="rounded-md bg-muted/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                {entry.message}
              </pre>
            ) : (
              <p className="text-sm leading-relaxed font-medium text-foreground">
                {entry.message}
              </p>
            )}
            {entry.detail && !entry.episodes?.length && (
              <pre className="rounded-md bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                {entry.detail}
              </pre>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleCopy(true)}
            >
              {copied ? (
                <CheckIcon aria-hidden="true" />
              ) : (
                <CopyIcon aria-hidden="true" />
              )}
              {copied ? "已复制" : "复制诊断"}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={opening}
              onClick={openDiagnosticDraft}
            >
              <BotIcon aria-hidden="true" />
              <span aria-live="polite">
                {opening ? "创建会话中…" : "交给 Agent 排查"}
              </span>
            </Button>
          </div>
          {output && (
            <section
              className="flex min-w-0 flex-col gap-2"
              aria-label={entry.context ? "相邻控制台输出" : "部署控制台"}
            >
              <h3 className="text-sm font-medium">
                {entry.context ? "相邻控制台输出" : "部署控制台"}
              </h3>
              <pre className="bg-muted/60 p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
                {output}
              </pre>
            </section>
          )}

          {entry.episodes && entry.episodes.length > 0 && (
            <HealthEpisodeList episodes={entry.episodes} />
          )}

          {d && status && (
            <section className="flex flex-col gap-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-medium">部署 #{d.number}</h3>
                  <Badge variant={status.variant}>{status.label}</Badge>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={
                    <Link
                      to={`/apps/${app.id}/versions?tab=${VERSION_TAB.HISTORY}`}
                    />
                  }
                >
                  部署记录
                  <ChevronRightIcon aria-hidden="true" />
                </Button>
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
                <dt className="text-muted-foreground">版本</dt>
                <dd className="font-mono tabular-nums">
                  {d.releaseVersion} · 配置快照 #{d.configNumber}
                </dd>
                {d.deployedBy && (
                  <>
                    <dt className="text-muted-foreground">操作人</dt>
                    <dd>{d.deployedBy}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">开始时间</dt>
                <dd className="font-mono tabular-nums">
                  {formatDateTime(d.createdAt)}
                </dd>
                {d.finishedAt && (
                  <>
                    <dt className="text-muted-foreground">结束时间</dt>
                    <dd className="font-mono tabular-nums">
                      {formatDateTime(d.finishedAt)}
                    </dd>
                  </>
                )}
              </dl>
              {entry.source === EVENT_KIND.DEPLOY && d.steps.length > 0 && (
                <ol className="flex flex-col gap-2 border-t pt-3">
                  {d.steps.map((step) => {
                    const detail = stripAnsi(step.detail)
                    const StepIcon =
                      step.status === STEP_STATUS.FAILED
                        ? XCircleIcon
                        : step.status === STEP_STATUS.SKIPPED
                          ? MinusCircleIcon
                          : CheckCircle2Icon
                    return (
                      <li
                        key={step.name}
                        className="flex items-start gap-2 text-xs"
                      >
                        <StepIcon
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 size-3.5 shrink-0",
                            step.status === STEP_STATUS.FAILED
                              ? "text-destructive"
                              : "text-muted-foreground"
                          )}
                        />
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                "font-medium",
                                step.status === STEP_STATUS.FAILED &&
                                  "text-destructive"
                              )}
                            >
                              {STEP_LABEL[step.name] ?? step.name}
                            </span>
                            {step.durationMs > 0 && (
                              <span className="font-mono text-muted-foreground tabular-nums">
                                {step.durationMs} ms
                              </span>
                            )}
                          </div>
                          {detail && (
                            <p className="whitespace-pre-wrap text-muted-foreground">
                              {detail}
                            </p>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </section>
          )}
        </scroll_area_primitive.Content>
      </ScrollArea>
    </div>
  )
}

/** 按日期分组日志，用左侧标记定位选中行，支持上下键浏览。 */
function LogRows({
  rows,
  keyword,
  selectedId,
  wrap,
  onSelect,
}: {
  rows: LogEntry[]
  keyword: string
  selectedId?: string
  wrap: boolean
  onSelect: (row: LogEntry | null) => void
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
    }
  }, [])

  const groups = useMemo(() => {
    const result: Array<{
      dayKey: string
      label: string
      items: Array<{ row: LogEntry; index: number }>
    }> = []
    rows.forEach((row, index) => {
      const dayKey = formatDateTime(row.at).slice(0, 10)
      const last = result[result.length - 1]
      if (last && last.dayKey === dayKey) {
        last.items.push({ row, index })
      } else {
        result.push({
          dayKey,
          label: formatDayHeading(dayKey),
          items: [{ row, index }],
        })
      }
    })
    return result
  }, [rows])

  /** 直接复制单行并短暂反馈结果。 */
  async function quickCopy(row: LogEntry) {
    const ok = await copyLogEntry(logText(row))
    if (!ok) return
    setCopiedId(row.id)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopiedId(null), 1500)
  }

  return (
    <div
      role="region"
      aria-label="日志记录"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      {groups.map((group) => (
        <section key={group.dayKey} aria-label={group.label}>
          <div
            className={cn(
              LOG_HEADER_CLASS,
              "sticky top-0 z-10 bg-card/95 backdrop-blur-xs"
            )}
          >
            <span className="text-xs font-medium text-muted-foreground">
              {group.label}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {group.items.length} 条
            </span>
          </div>
          <ul className="divide-y divide-border/40">
            {group.items.map(({ row, index }) => {
              const stamp = formatDateTime(row.at)
              const selectedRow = row.id === selectedId
              const isStream =
                row.source === LOG_STREAM.STDOUT ||
                row.source === LOG_STREAM.STDERR
              const isCopied = copiedId === row.id

              return (
                <li key={row.id} className="group relative flex items-center">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none absolute inset-y-1.5 start-0 w-0.5 rounded-full transition-colors",
                      selectedRow ? "bg-primary" : "bg-transparent"
                    )}
                  />
                  <button
                    ref={(el) => {
                      rowRefs.current[index] = el
                    }}
                    type="button"
                    aria-expanded={selectedRow}
                    onClick={() => onSelect(selectedRow ? null : row)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        onSelect(null)
                        return
                      }
                      if (
                        event.key !== "ArrowUp" &&
                        event.key !== "ArrowDown"
                      ) {
                        return
                      }
                      event.preventDefault()
                      const nextIndex =
                        index + (event.key === "ArrowUp" ? -1 : 1)
                      const next = rows[nextIndex]
                      if (!next) return
                      rowRefs.current[nextIndex]?.focus()
                      if (selectedId) onSelect(next)
                    }}
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        statusDotClass(row)
                      )}
                    />
                    <time
                      dateTime={row.at}
                      title={stamp}
                      className="w-16 shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
                    >
                      {stamp.slice(11)}
                    </time>
                    <span className="flex w-16 shrink-0 items-center">
                      <Badge variant={sourceBadgeVariant(row)}>
                        {SOURCE_LABEL[row.source]}
                      </Badge>
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 text-foreground max-sm:basis-full",
                        wrap ? "wrap-anywhere whitespace-pre-wrap" : "truncate",
                        isStream && "font-mono text-xs"
                      )}
                    >
                      <HighlightText text={row.message} keyword={keyword} />
                    </span>
                    {row.episodes && row.episodes.length > 1 && (
                      <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline">
                        {row.episodes.length} 次
                      </span>
                    )}
                    {row.deployment && row.source !== EVENT_KIND.DEPLOY && (
                      <span className="hidden shrink-0 font-mono text-xs text-muted-foreground tabular-nums md:inline">
                        #{row.deployment.number} ·{" "}
                        {row.deployment.releaseVersion}
                      </span>
                    )}
                    <ChevronRightIcon
                      aria-hidden="true"
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground transition-opacity duration-150",
                        selectedRow
                          ? "opacity-100"
                          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                      )}
                    />
                  </button>
                  <div
                    className={cn(
                      "pe-2 transition-opacity duration-150",
                      isCopied
                        ? "opacity-100"
                        : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                    )}
                  >
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label="复制该条日志"
                            onClick={() => void quickCopy(row)}
                          />
                        }
                      >
                        {isCopied ? (
                          <CheckIcon aria-hidden="true" />
                        ) : (
                          <CopyIcon aria-hidden="true" />
                        )}
                      </TooltipTrigger>
                      <TooltipContent>
                        {isCopied ? "已复制" : "复制"}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** 时间线共用一行筛选和刷新操作，各来源独立保留上次成功的快照。 */
export function AppEvents() {
  const { app } = useAppContext()
  const [scope, setScope] = useState<LogScope>(LOG_SOURCE.ALL)
  const filters = useRuleQuery(logRuleEditor.toRule, toast.error)
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [query, setQuery] = useState("")
  const [wrap, setWrap] = useState(false)
  const [paused, setPaused] = useState(false)
  const [params] = useSearchParams()
  const linkedDeployment = params.get("deployment")
  const [selected, setSelected] = useState<
    | {
        appId: string
        row: LogEntry
      }
    | null
    | undefined
  >(undefined)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const deps = [app.id, app.liveDeploymentId]
  const logs = useResource((signal) => subAppsApi.logs(app.id, signal), deps)
  const events = useResource(
    (signal) => subAppsApi.events(app.id, "", signal),
    deps
  )
  const deployments = useResource(
    (signal) => subAppsApi.deployments(app.id, signal),
    deps
  )
  const loading = logs.loading || events.loading || deployments.loading
  const initialLoad =
    (logs.loading && !logs.data) ||
    (events.loading && !events.data) ||
    (deployments.loading && !deployments.data)
  const { reload: reloadLogs } = logs
  const { reload: reloadEvents } = events
  const { reload: reloadDeployments } = deployments

  /** 等待三路请求结束后再计时，避免慢请求被下次轮询中断。 */
  const refresh = useCallback(
    () => Promise.all([reloadLogs(), reloadEvents(), reloadDeployments()]),
    [reloadLogs, reloadEvents, reloadDeployments]
  )
  useEffect(() => {
    if (paused || loading) return
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [paused, loading, refresh])

  /** 按 `/` 快速聚焦日志搜索框。 */
  useEffect(() => {
    /** 不抢占规则编辑器及输入框的快捷键。 */
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          target.closest('[role="dialog"],[role="combobox"],[role="listbox"]'))
      ) {
        return
      }
      event.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const rows = useMemo(
    () => mergeLogs(logs.data, events.data ?? [], deployments.data ?? []),
    [logs.data, events.data, deployments.data]
  )

  const fields = useMemo(
    () => logFilterFields(rows, deployments.data ?? []),
    [rows, deployments.data]
  )
  const matches = useMemo(() => compileLogFilter(filters.rule), [filters.rule])
  const keyword = query.trim().toLowerCase()
  const { counts, visible } = useMemo(() => {
    const counts = {
      [LOG_SOURCE.ALL]: 0,
      [LOG_SOURCE.APP]: 0,
      [LOG_SOURCE.PLATFORM]: 0,
      issues: 0,
    }
    const visible: LogEntry[] = []
    for (const row of rows) {
      if (
        !matches(row) ||
        (keyword && !logText(row).toLowerCase().includes(keyword))
      )
        continue
      const group =
        row.source === LOG_STREAM.STDOUT || row.source === LOG_STREAM.STDERR
          ? LOG_SOURCE.APP
          : LOG_SOURCE.PLATFORM
      const inScope = scope === LOG_SOURCE.ALL || scope === group
      // 每个快捷入口的数量代表点击后能看到的记录数。
      if (inScope && row.issue) counts.issues++
      if (issuesOnly && !row.issue) continue
      counts[LOG_SOURCE.ALL]++
      counts[group]++
      if (inScope) visible.push(row)
    }
    return { counts, visible }
  }, [rows, matches, keyword, scope, issuesOnly])

  const filtered =
    scope !== LOG_SOURCE.ALL ||
    issuesOnly ||
    !!keyword ||
    filters.query.rules.length > 0
  const failures = [
    { label: "应用输出", ...logs },
    { label: "平台记录", ...events },
    { label: "部署记录", ...deployments },
  ].filter((item) => item.error)

  // 按快照保留正在阅读的内容，即使它刚刚滚出实例输出的尾部。
  const detail =
    selected === undefined && linkedDeployment
      ? (rows.find((row) => row.id === "deployment:" + linkedDeployment) ??
        null)
      : selected?.appId === app.id
        ? (visible.find((row) => row.id === selected.row.id) ?? selected.row)
        : null
  const selectedIndex = detail
    ? visible.findIndex((row) => row.id === detail.id)
    : -1

  /** 一次恢复全部分组、规则、搜索和异常开关。 */
  function clearFilters() {
    filters.setQuery(createFilterQuery())
    setScope(LOG_SOURCE.ALL)
    setIssuesOnly(false)
    setQuery("")
    setSelected(null)
  }

  return (
    <div className="@container/logs flex h-full min-h-96 flex-col">
      <h1 className="sr-only">运行日志</h1>
      <Card className="min-h-0 flex-1 gap-0 pb-0">
        <CardHeader className="border-b">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <SegmentedSwitch
              className="max-w-full flex-wrap @max-xl/logs:w-full @max-xl/logs:*:flex-1"
              value={scope}
              onValueChange={(value) => {
                if (value) {
                  setScope(value as LogScope)
                  setSelected(null)
                }
              }}
              aria-label="日志分组"
            >
              {SCOPE_OPTIONS.map((option) => (
                <SegmentedSwitchItem key={option.value} value={option.value}>
                  <span>{option.label}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {counts[option.value]}
                  </span>
                </SegmentedSwitchItem>
              ))}
            </SegmentedSwitch>

            {(counts.issues > 0 || issuesOnly) && (
              <Button
                type="button"
                size="sm"
                variant={issuesOnly ? "destructive" : "outline"}
                aria-pressed={issuesOnly}
                onClick={() => {
                  setIssuesOnly((prev) => !prev)
                  setSelected(null)
                }}
              >
                <AlertCircleIcon aria-hidden="true" />
                <span className="sr-only @[22rem]/logs:not-sr-only">
                  仅看异常
                </span>
                <span className="tabular-nums opacity-80">{counts.issues}</span>
              </Button>
            )}
            {filtered && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={clearFilters}
              >
                重置
              </Button>
            )}
            <div className="flex min-w-0 flex-1 basis-72 items-center justify-end gap-2 @max-4xl/logs:order-last @max-4xl/logs:basis-full">
              <div className="min-w-0 flex-1 @4xl/logs:max-w-64">
                <InputGroup>
                  <InputGroupAddon align="inline-start">
                    <SearchIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    ref={searchInputRef}
                    type="search"
                    value={query}
                    placeholder="搜索日志、版本或步骤"
                    aria-label="搜索日志"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        if (query) {
                          setSelected(null)
                          setQuery("")
                        } else {
                          event.currentTarget.blur()
                        }
                      }
                    }}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setSelected(null)
                    }}
                  />
                  <InputGroupAddon align="inline-end">
                    {query ? (
                      <InputGroupButton
                        size="icon-xs"
                        aria-label="清除搜索"
                        onClick={() => {
                          setQuery("")
                          setSelected(null)
                          searchInputRef.current?.focus()
                        }}
                      >
                        <XIcon aria-hidden="true" />
                      </InputGroupButton>
                    ) : (
                      <Kbd className="hidden sm:inline-flex" aria-hidden="true">
                        /
                      </Kbd>
                    )}
                  </InputGroupAddon>
                </InputGroup>
              </div>
              <RuleFilters
                fields={fields}
                query={filters.query}
                onQueryChange={(next) => {
                  if (filters.setQuery(next)) setSelected(null)
                }}
                labels={{
                  filtersLabel: "日志规则",
                  builderEmpty: "全部日志",
                  showRecords: "筛选日志",
                }}
              />
            </div>
            <div className="ml-auto flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      size="xs"
                      variant="ghost"
                      type="button"
                      aria-pressed={paused}
                      onClick={() => {
                        setPaused(!paused)
                        if (paused) void refresh()
                      }}
                    />
                  }
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-full",
                      paused
                        ? "bg-muted-foreground/50"
                        : "animate-pulse bg-success motion-reduce:animate-none"
                    )}
                  />
                  <span>{paused ? "已暂停" : "实时"}</span>
                  {paused ? (
                    <PlayIcon className="size-3" aria-hidden="true" />
                  ) : (
                    <PauseIcon className="size-3" aria-hidden="true" />
                  )}
                </TooltipTrigger>
                <TooltipContent>
                  {paused ? "恢复自动刷新" : "暂停自动刷新"}
                </TooltipContent>
              </Tooltip>
              <Button
                type="button"
                size="sm"
                aria-label="自动换行"
                title="自动换行"
                variant={wrap ? "secondary" : "outline"}
                aria-pressed={wrap}
                onClick={() => setWrap(!wrap)}
              >
                <WrapTextIcon aria-hidden="true" />
                <span className="hidden @5xl/logs:inline">自动换行</span>
              </Button>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="outline"
                      disabled={loading}
                      aria-label="刷新日志"
                      onClick={() => void refresh()}
                    />
                  }
                >
                  <RefreshCwIcon
                    aria-hidden="true"
                    className={cn(
                      loading && "animate-spin motion-reduce:animate-none"
                    )}
                  />
                </TooltipTrigger>
                <TooltipContent>立即刷新</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </CardHeader>

        <div className="flex min-h-0 flex-1 overflow-clip">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {logs.data?.notice && (
              <div className="flex items-center gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                <InfoIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span>
                  {deployments.data?.some((d) =>
                    d.steps.some((step) => step.console?.length)
                  )
                    ? "当前无实时输出，可查看失败部署时保留的控制台日志"
                    : logs.data.notice}
                </span>
              </div>
            )}
            {failures.length > 0 && (
              <div className="flex flex-col gap-2 border-b p-3">
                {failures.map((f) => (
                  <RegionError
                    key={f.label}
                    message={f.label + " · " + f.error}
                    onRetry={() => void f.reload()}
                  />
                ))}
              </div>
            )}
            {initialLoad && (
              <div
                role="status"
                aria-label="正在加载日志"
                className="flex flex-col gap-2.5 p-4"
              >
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-5/6" />
                <Skeleton className="h-8 w-3/4" />
              </div>
            )}
            {visible.length > 0 ? (
              <LogRows
                key={scope + ":" + issuesOnly + ":" + keyword}
                rows={visible}
                wrap={wrap}
                keyword={keyword}
                selectedId={detail?.id}
                onSelect={(row) =>
                  setSelected(row ? { appId: app.id, row } : null)
                }
              />
            ) : (
              !initialLoad &&
              failures.length === 0 && (
                <div className="flex flex-1 items-center justify-center p-6">
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <TerminalIcon aria-hidden="true" />
                      </EmptyMedia>
                      <EmptyTitle>
                        {filtered ? "没有匹配的日志" : "暂无日志"}
                      </EmptyTitle>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (filtered) {
                            clearFilters()
                          } else {
                            void refresh()
                          }
                        }}
                      >
                        {filtered ? "清除筛选" : "重新加载"}
                      </Button>
                    </EmptyContent>
                  </Empty>
                </div>
              )
            )}
          </div>

          <InspectorDock
            label="日志详情"
            resizeLabel="调整日志详情宽度"
            title="日志详情"
            description="查看完整日志和关联部署"
            open={!!detail}
            onClose={() => setSelected(null)}
          >
            {detail && (
              <LogDetail
                key={detail.id}
                entry={detail}
                position={selectedIndex >= 0 ? selectedIndex + 1 : 0}
                total={visible.length}
                hasPrev={selectedIndex > 0}
                hasNext={
                  selectedIndex >= 0 && selectedIndex < visible.length - 1
                }
                onPrev={() => {
                  const prev = visible[selectedIndex - 1]
                  if (prev) setSelected({ appId: app.id, row: prev })
                }}
                onNext={() => {
                  const next = visible[selectedIndex + 1]
                  if (next) setSelected({ appId: app.id, row: next })
                }}
                onClose={() => setSelected(null)}
              />
            )}
          </InspectorDock>
        </div>
      </Card>
    </div>
  )
}
