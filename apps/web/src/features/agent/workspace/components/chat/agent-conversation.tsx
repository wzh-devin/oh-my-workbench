import { useLayoutEffect, useMemo, useRef } from "react"
import { WORKSPACE_TOOL_NAME } from "@workbench/agent-tools/enums"
import {
  FilePenLineIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderIcon,
  ListTodoIcon,
  MailIcon,
  NotebookPenIcon,
  SquareCodeIcon,
  TableIcon,
  TerminalIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { toast } from "sonner"
import { cn } from "cn"
import type { StickToBottomContext } from "use-stick-to-bottom"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Badge } from "@/components/reui/badge"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { ArcTextShimmer } from "@/components/arc/text-shimmer/text-shimmer"
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation"
import { AgentMarkdown, AgentMarkdownProvider } from "./agent-markdown"
import { AgentCopyButton, AgentMessageActions } from "./agent-message-actions"
import { AgentComposer } from "../composer/agent-composer"
import { AppActionCard } from "./app-action-card"
import { AgentApproval } from "./agent-approval"
import { AgentDocumentAttachment } from "../preview/agent-document-attachment"
import { AgentAttachments } from "../composer/agent-attachments"
import { AgentPlanMessageCard } from "./agent-plan-message"
import {
  AgentPlanToolActivity,
  AgentToolCallGroup,
  getPlanToolActivity,
  getToolGroupActivity,
  partitionMessageTimeline,
} from "./agent-tool-call"
import type { ChatMessagePart, ChatUsage } from "../../api/chat-api"
import { workspaceApi } from "../../api/workspace-api"
import { projectMessageReferences } from "../../model/resources"
import { AgentTurnMinimap } from "./agent-turn-minimap"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import { type AgentMessage, type AgentReference } from "../../model/agent-state"
import styles from "../../styles/agent-composer.module.css"
import chatStyles from "../../styles/agent-chat.module.css"

const STARTERS = [
  {
    title: "从邮件提取待办",
    icon: MailIcon,
    prompt: "整理邮箱中需要跟进的事项，提取为待办清单，并保留邮件来源。",
    pages: ["mail", "todos"],
  },
  {
    title: "汇总笔记与资料",
    icon: NotebookPenIcon,
    prompt:
      "结合记事本和资产中的相关资料，整理一份摘要，标明来源和待确认的问题。",
    pages: ["notes", "assets"],
  },
  {
    title: "梳理待办优先级",
    icon: ListTodoIcon,
    prompt: "梳理当前待办，按紧急程度和依赖关系给出处理顺序。",
    pages: ["todos"],
  },
  {
    title: "检查或解释代码",
    icon: SquareCodeIcon,
    prompt: "帮我检查下面的代码，说明它的作用、潜在问题和修改建议：\n\n",
    pages: [],
  },
  {
    title: "起草文档与方案",
    icon: FileTextIcon,
    prompt: "帮我起草一份清晰的结构化方案文档，包含背景、目标和执行步骤：",
    pages: ["notes"],
  },
  {
    title: "整理数据与表格",
    icon: TableIcon,
    prompt: "帮我把下面的信息整理成对比表格，并给出关键结论：\n\n",
    pages: ["assets"],
  },
]

/** Maps current and historical tool names to the existing conversation icons. */
function resolveToolIcon(name: string) {
  switch (name) {
    case WORKSPACE_TOOL_NAME.LIST_FILES:
      return FolderIcon
    case WORKSPACE_TOOL_NAME.READ:
    case WORKSPACE_TOOL_NAME.READ_IMAGE:
    case WORKSPACE_TOOL_NAME.SEARCH:
    case WORKSPACE_TOOL_NAME.READ_FILE:
      return FileTextIcon
    case WORKSPACE_TOOL_NAME.WRITE_FILE:
    case WORKSPACE_TOOL_NAME.APPLY_PATCH:
    case WORKSPACE_TOOL_NAME.EDIT_FILE:
      return FilePenLineIcon
    case WORKSPACE_TOOL_NAME.DELETE_FILE:
      return Trash2Icon
    case WORKSPACE_TOOL_NAME.JOB:
    case WORKSPACE_TOOL_NAME.RUN_COMMAND:
      return TerminalIcon
    case WORKSPACE_TOOL_NAME.OFFICE_PARSE:
      return FileSpreadsheetIcon
    default:
      return WrenchIcon
  }
}

/** 页面与侧栏共用会话；侧栏只收紧展示，不复制任务和附件状态。 */
export function AgentConversation({
  onPreview,
  onOpenDocument,
  compact = false,
}: {
  onPreview: (reference: AgentReference) => void
  onOpenDocument: () => void
  compact?: boolean
}) {
  const { active, apps, mentionApps, dispatch, live, resolvedWorkspaceId } =
    useAgentWorkspace()
  // 操作标识随工具回执持久化，显示名始终取当前应用目录（含已安装的技能与 MCP）。
  const appLabels = useMemo(() => {
    const labels = new Map<string, string>()
    for (const app of mentionApps) {
      labels.set(app.id, app.name)
      for (const action of app.actions) labels.set(action.appMode, action.title)
    }
    return labels
  }, [mentionApps])
  const latest = live.messages.at(-1)
  const approval = live.pendingApproval
  const approvalLabel = approval?.appMode && appLabels.get(approval.appMode)
  const approvalCount = approval?.targetCount
    ? `（${approval.targetCount} 项）`
    : ""
  const reduced = Boolean(useReducedMotion())
  const input = useRef<HTMLTextAreaElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const conversationRef = useRef<StickToBottomContext>(null)
  const isLiveSession = active?.saved && live.sessionId === active.id
  const messages = useMemo<
    (AgentMessage & {
      status?: string
      durationMs?: number
      rawParts?: ChatMessagePart[]
      isPlan?: boolean
      errorCode?: string
      usage?: ChatUsage
    })[]
  >(
    () =>
      isLiveSession
        ? live.messages.map((message) => ({
            id: message.id,
            role: message.role,
            text: message.parts
              .filter((part) => part.type === "text")
              .map((part) => part.text ?? "")
              .join("\n"),
            references: projectMessageReferences(
              message.id,
              message.parts,
              resolvedWorkspaceId
            ),
            status: message.status,
            durationMs: message.durationMs,
            rawParts: message.parts,
            isPlan: message.isPlan ?? message.runId === live.pendingPlanRunId,
            errorCode: message.errorCode,
            usage: message.usage,
          }))
        : (active?.messages ?? []),
    [
      active?.messages,
      isLiveSession,
      live.messages,
      live.pendingPlanRunId,
      resolvedWorkspaceId,
    ]
  )
  const count = messages.length
  // 按消息时间顺序一次遍历，既为 write_file 还原准确的修改前快照，又为正文中文件链接提供零延迟预览缓存。
  const { timelinesByMessageId, knownFiles, filePaths } = useMemo(() => {
    const snapshots = new Map<string, string>()
    const paths = new Set<string>()
    const timelines = new Map<
      string,
      ReturnType<typeof partitionMessageTimeline>
    >()
    for (const message of messages) {
      if (message.role !== "assistant") continue
      if (active?.saved && message.rawParts) {
        timelines.set(
          message.id,
          partitionMessageTimeline(
            message.rawParts,
            snapshots,
            paths,
            appLabels
          )
        )
      } else {
        timelines.set(message.id, {
          processItems: [],
          finalText: message.text,
        })
      }
    }
    return {
      timelinesByMessageId: timelines,
      knownFiles: snapshots,
      filePaths: paths,
    }
  }, [active?.saved, messages, appLabels])
  const activeRunId = isLiveSession ? live.activeRun?.id : undefined
  const executionIndex = activeRunId
    ? live.messages.findIndex(
        (message) =>
          message.runId === activeRunId &&
          message.role === "assistant" &&
          message.planSteps?.length
      )
    : -1
  const activeExecution = live.messages[executionIndex]
  const planTools =
    activeExecution?.planSteps &&
    getPlanToolActivity(
      activeExecution.parts,
      activeExecution.planSteps,
      live.pendingApproval?.toolCallId,
      appLabels
    )
  // 计划步骤与底部未归属工具活动使用同一个紧凑子行。
  const renderPlanTools = (step: number) => {
    const tools = planTools?.get(step)
    return tools ? (
      <AgentPlanToolActivity tools={tools} resolveIcon={resolveToolIcon} />
    ) : undefined
  }
  const unattributedTools = planTools?.get(0)
  const unattributedSummary = unattributedTools?.length
    ? getToolGroupActivity(unattributedTools)
    : undefined
  // 执行面板优先使用已确认计划文档的真实标题（忽略“执行步骤”等通用小节名），无有效标题时回退原始请求。
  const proposal = live.messages[executionIndex - 2]
  const goalMessage = live.messages[executionIndex - 3]
  const rawHeading =
    proposal?.isPlan && live.messages[executionIndex - 1]?.runId === activeRunId
      ? proposal.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text ?? "")
          .join("\n")
          .match(/^ {0,3}#{1,2}[ \t]+(.+?)[ \t]*#*[ \t]*$/m)?.[1]
          ?.trim()
          .slice(0, 120)
      : undefined
  const proposalHeading =
    rawHeading &&
    !/^(执行步骤|实施步骤|步骤|计划|执行计划|plan|steps)$/i.test(rawHeading)
      ? rawHeading
      : undefined
  const planGoal =
    proposalHeading ||
    (proposal?.isPlan &&
    live.messages[executionIndex - 1]?.runId === activeRunId &&
    goalMessage?.runId === proposal.runId &&
    goalMessage.role === "user"
      ? goalMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text ?? "")
          .join("\n")
          .trim()
          .slice(0, 120) || undefined
      : undefined)
  const started = count > 0
  const previousPhase = useRef(started)

  useLayoutEffect(() => {
    if (previousPhase.current === started) return
    previousPhase.current = started
    const animation = surface.current?.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      {
        ...(window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? { duration: 150 }
          : { duration: 200 }),
        easing: "cubic-bezier(0.22,1,0.36,1)",
      }
    )
    return () => animation?.cancel()
  }, [started])

  const previousSession = useRef(active?.id)
  useLayoutEffect(() => {
    if (previousSession.current === active?.id) return
    previousSession.current = active?.id
    input.current?.focus()
  }, [active?.id])

  if (!active)
    return (
      <ConversationEmptyState>
        <p className="text-sm font-medium">暂无会话</p>
      </ConversationEmptyState>
    )

  /** 示例只引用目录中当前可用的应用。 */
  const start = (starter: (typeof STARTERS)[number]) => {
    if (active.saved) {
      dispatch({ type: "draft", id: active.id, value: starter.prompt })
      input.current?.focus()
      return
    }
    const missing = apps.filter(
      (page) =>
        starter.pages.includes(page.id) &&
        !active.references.some(
          (reference) =>
            reference.kind === "page" && reference.href === page.href
        )
    )
    if (active.references.length + missing.length > 8) {
      toast.error("最多添加 8 个引用，请先移除不需要的引用")
      return
    }
    for (const page of missing)
      dispatch({
        type: "attach",
        id: active.id,
        reference: {
          id: crypto.randomUUID(),
          kind: "page",
          appId: page.id,
          name: page.name,
          href: page.href,
        },
      })
    dispatch({ type: "draft", id: active.id, value: starter.prompt })
    input.current?.focus()
  }

  return (
    <div
      ref={surface}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        !count && "overflow-y-auto"
      )}
    >
      {count > 0 && (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <Conversation
            key={active.id}
            contextRef={conversationRef}
            className={cn("min-h-0 flex-1", chatStyles.conversationScroll)}
            aria-label="对话记录"
          >
            <ConversationContent className="mx-auto w-full max-w-3xl gap-6 sm:p-6">
              {active.saved && live.nextCursor && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={live.loadingOlder}
                  onClick={() => void live.loadOlder()}
                >
                  {live.loadingOlder ? "正在加载…" : "加载更早消息"}
                </Button>
              )}
              <AgentMarkdownProvider
                workspaceId={resolvedWorkspaceId}
                knownFiles={knownFiles}
                filePaths={filePaths}
                onPreview={onPreview}
              >
                <div className={chatStyles.thread}>
                  {messages.map((message) =>
                    message.role === "user" ? (
                      (() => {
                        const userText = message.text.trim()
                        const imageRefs = message.references.filter(
                          (
                            ref
                          ): ref is Extract<
                            AgentReference,
                            { kind: "file" }
                          > & {
                            previewUrl: string
                          } =>
                            ref.kind === "file" &&
                            Boolean(ref.mediaType?.startsWith("image/")) &&
                            Boolean(ref.previewUrl)
                        )
                        const otherRefs = message.references.filter(
                          (ref) => !imageRefs.some((img) => img.id === ref.id)
                        )
                        return (
                          <motion.div
                            key={message.id}
                            data-turn-id={message.id}
                            className={cn(
                              "group/user-turn",
                              chatStyles.userTurn,
                              "scroll-mt-6"
                            )}
                            initial={reduced ? false : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={
                              reduced
                                ? { duration: 0 }
                                : motionTokens.spring.snappy
                            }
                          >
                            {imageRefs.length > 0 && (
                              <div
                                className="flex flex-wrap justify-end gap-2"
                                aria-label="已上传图片"
                              >
                                {imageRefs.map((img) => (
                                  <button
                                    key={img.id}
                                    type="button"
                                    title={img.name}
                                    aria-label={`预览图片 ${img.name}`}
                                    onClick={() => onPreview(img)}
                                    className="group/thumb size-20 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-border bg-muted transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                  >
                                    <img
                                      src={img.previewUrl}
                                      alt={img.name}
                                      loading="lazy"
                                      className="size-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                            {userText && (
                              <div className={chatStyles.userBubble}>
                                {userText}
                              </div>
                            )}
                            {otherRefs.length > 0 && (
                              <AgentAttachments
                                references={otherRefs}
                                onPreview={(ref) => {
                                  if (
                                    ref.kind === "file" &&
                                    !ref.content &&
                                    !ref.previewUrl &&
                                    ref.workspacePath &&
                                    resolvedWorkspaceId
                                  ) {
                                    void workspaceApi
                                      .readFile(
                                        resolvedWorkspaceId,
                                        ref.workspacePath
                                      )
                                      .then((content) =>
                                        onPreview({
                                          ...ref,
                                          name: ref.workspacePath ?? ref.name,
                                          content,
                                        })
                                      )
                                      .catch((cause) => {
                                        toast.error(
                                          cause instanceof Error
                                            ? cause.message
                                            : `无法预览 ${ref.name}`
                                        )
                                      })
                                    return
                                  }
                                  onPreview(ref)
                                }}
                                className="justify-end"
                              />
                            )}
                            {userText && (
                              <div className="flex items-center justify-end gap-1 opacity-0 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-focus-within/user-turn:opacity-100 group-hover/user-turn:opacity-100 motion-reduce:transition-none">
                                <AgentCopyButton
                                  text={userText}
                                  label="复制消息"
                                />
                              </div>
                            )}
                          </motion.div>
                        )
                      })()
                    ) : (
                      <motion.div
                        key={message.id}
                        className={chatStyles.assistantTurn}
                        initial={reduced ? false : { opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={
                          reduced ? { duration: 0 } : motionTokens.spring.snappy
                        }
                      >
                        {message.plan ? (
                          <AgentPlanMessageCard
                            message={message}
                            plan={message.plan}
                            onPreview={onPreview}
                          />
                        ) : (
                          (() => {
                            const hasRunningTool = Boolean(
                              message.rawParts?.some(
                                (part) =>
                                  part.type === "tool_call" &&
                                  (part.status === "running" ||
                                    part.status === "preparing")
                              )
                            )
                            const isMessageActive =
                              message.status === "pending" ||
                              message.status === "running" ||
                              message.status === "streaming" ||
                              hasRunningTool
                            const timeline = timelinesByMessageId.get(
                              message.id
                            ) ?? {
                              processItems: [],
                              finalText: message.text,
                            }
                            const copyText = timeline.finalText || message.text
                            const planMarkdown = message.isPlan
                              ? timeline.finalText
                              : ""
                            return (
                              <>
                                {active.saved &&
                                  timeline.processItems.length > 0 && (
                                    <AgentToolCallGroup
                                      items={timeline.processItems}
                                      isRunning={isMessageActive}
                                      durationMs={
                                        live.durationMsByMessage[message.id] ??
                                        message.durationMs
                                      }
                                      startedAtMs={
                                        live.runStartedAtByMessage[message.id]
                                      }
                                      resolveIcon={resolveToolIcon}
                                      onPreview={onPreview}
                                    />
                                  )}
                                {isMessageActive &&
                                timeline.processItems.length === 0 &&
                                !timeline.finalText ? (
                                  <div
                                    role="status"
                                    aria-label="正在思考并生成回复"
                                    className={chatStyles.thinkingPill}
                                  >
                                    <span
                                      className={chatStyles.liveRing}
                                      aria-hidden="true"
                                    />
                                    <ArcTextShimmer>
                                      正在思考并生成回复…
                                    </ArcTextShimmer>
                                  </div>
                                ) : planMarkdown ? (
                                  <AgentPlanMessageCard
                                    message={message}
                                    markdown={planMarkdown}
                                    onPreview={onPreview}
                                  />
                                ) : timeline.finalText ? (
                                  <div className={chatStyles.assistantBody}>
                                    <AgentMarkdown mode="static">
                                      {timeline.finalText}
                                    </AgentMarkdown>
                                  </div>
                                ) : null}
                                {active.saved &&
                                  message.status === "failed" && (
                                    <Badge variant="destructive-light">
                                      {message.errorCode === "RUN_TIMEOUT"
                                        ? "已超时"
                                        : "失败"}
                                    </Badge>
                                  )}
                                {active.saved &&
                                  message.status === "interrupted" && (
                                    <Badge variant="warning-light">
                                      已中断
                                    </Badge>
                                  )}
                                {active.saved &&
                                  message.status === "cancelled" && (
                                    <Badge variant="info-light">已停止</Badge>
                                  )}
                                {!active.saved && active.document && (
                                  <ul
                                    className="flex min-w-0 list-disc flex-col gap-1 pl-5"
                                    aria-label="生成的文档"
                                  >
                                    <AgentDocumentAttachment
                                      document={active.document}
                                      onOpen={onOpenDocument}
                                    />
                                  </ul>
                                )}
                                {copyText &&
                                  !isMessageActive &&
                                  !planMarkdown && (
                                    <AgentMessageActions
                                      message={message}
                                      text={copyText}
                                      usage={message.usage}
                                      allowBranch={!active.saved}
                                    />
                                  )}
                              </>
                            )
                          })()
                        )}
                      </motion.div>
                    )
                  )}
                </div>
              </AgentMarkdownProvider>
            </ConversationContent>
            <ConversationScrollButton />
          </Conversation>
          {!compact && (
            <AgentTurnMinimap
              key={`minimap-${active.id}`}
              sessionId={active.id}
              messages={messages}
              conversationRef={conversationRef}
            />
          )}
        </div>
      )}
      <div
        className={cn(
          "mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-6 p-4 sm:p-6",
          !count && "my-auto lg:pb-16",
          (activeExecution || live.pendingApproval) && "max-h-full"
        )}
      >
        {active.saved && live.loading && (
          <div
            role="status"
            aria-label="正在加载消息"
            className="flex flex-col gap-3"
          >
            <Skeleton className="h-12 w-3/4 motion-reduce:animate-none" />
            <Skeleton className="h-16 w-full motion-reduce:animate-none" />
          </div>
        )}
        {active.saved && live.error && (
          <div
            role="alert"
            className="flex items-center gap-2 text-sm text-destructive"
          >
            <span>{live.error}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={live.retry}
            >
              重试
            </Button>
          </div>
        )}
        {!count && !compact && (
          <motion.h1
            className="text-center text-2xl font-medium tracking-tight text-foreground sm:text-[28px]"
            initial={reduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: reduced ? 0 : motionTokens.duration.considered,
              ease: [...motionTokens.ease.enter],
            }}
          >
            有什么需要处理？
          </motion.h1>
        )}
        <div className="flex min-h-0 min-w-0 flex-col gap-2">
          {isLiveSession &&
            !approval &&
            live.submittedRunId &&
            latest?.role === "assistant" &&
            latest.runId === live.submittedRunId &&
            latest.status === "completed" && (
              <AppActionCard
                key={latest.id}
                parts={latest.parts}
                onDismiss={live.dismissAction}
              />
            )}
          <AgentApproval
            key={`approval-${active.id}`}
            pending={
              active.saved && live.sessionId === active.id
                ? approval && approvalLabel
                  ? {
                      ...approval,
                      title: `确认${approvalLabel}${approvalCount}`,
                    }
                  : approval
                : null
            }
            disabled={live.resolvingApproval}
            onApprove={() => void live.resolveApproval(true)}
            onReject={() => void live.resolveApproval(false)}
          />
          <div className={live.pendingApproval ? "shrink-0" : "contents"}>
            <AgentComposer
              key={active.id}
              inputRef={input}
              onPreview={onPreview}
              executionPlan={
                activeExecution?.planSteps && {
                  id: activeExecution.id,
                  steps: activeExecution.planSteps.map((step, index) => ({
                    ...step,
                    toolActivity: renderPlanTools(index + 1),
                  })),
                  goal: planGoal,
                  footerActivity: renderPlanTools(0),
                  collapsedSummary: unattributedSummary,
                }
              }
            />
          </div>
        </div>
        {!count && !compact && (
          <motion.div
            className="flex flex-col items-center gap-1.5"
            aria-label="快捷任务"
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: reduced ? 0 : motionTokens.duration.considered,
              ease: [...motionTokens.ease.enter],
              delay: reduced ? 0 : 0.06,
            }}
          >
            <div className={styles.starterRow}>
              {STARTERS.slice(0, 4).map((starter) => (
                <button
                  key={starter.title}
                  type="button"
                  className={styles.starterBtn}
                  onClick={() => start(starter)}
                >
                  <starter.icon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span>{starter.title}</span>
                </button>
              ))}
            </div>
            <div className={styles.starterRow}>
              {STARTERS.slice(4).map((starter) => (
                <button
                  key={starter.title}
                  type="button"
                  className={styles.starterBtn}
                  onClick={() => start(starter)}
                >
                  <starter.icon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span>{starter.title}</span>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </div>
    </div>
  )
}
