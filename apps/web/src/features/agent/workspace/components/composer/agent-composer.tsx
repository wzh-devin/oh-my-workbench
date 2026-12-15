import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react"
import {
  ArrowUpIcon,
  CornerDownRightIcon,
  FileTextIcon,
  LinkIcon,
  ListChecksIcon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Link, useLocation, useNavigate } from "react-router"
import { toast } from "sonner"
import {
  AgentPlan,
  type AgentPlanStep,
} from "@/components/arc/agent-plan/agent-plan"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import {
  AgentApprovalPicker,
  AgentComposerPlusMenu,
  AgentComposerTray,
} from "./agent-composer-bar"
import { AgentPlanConfirm } from "../chat/agent-plan-confirm"
import { AgentSteerQueue } from "./agent-steer-queue"
import {
  AgentMentionPopover,
  filterMentionPages,
  type MentionCandidate,
} from "./agent-mention-popover"
import { AgentModelPicker } from "./agent-model-picker"
import { AgentContextUsage } from "../chat/agent-usage"
import { snapReasoningEffort } from "../../model/composer-options"
import {
  AGENT_PAGE_ICONS,
  MENTION_KIND_ICONS,
} from "../../model/composer-options"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import { workspaceApi } from "../../api/workspace-api"
import {
  MENTION_KIND,
  mentionKind,
  type ChatMessageAttachment,
} from "../../api/chat-api"
import type { AgentReference, AgentSteerItem } from "../../model/agent-state"
import styles from "../../styles/agent-composer.module.css"

const ACCEPTED_FILES =
  ".md,.txt,.json,.ts,.tsx,.js,.jsx,.py,.go,.csv,.css,.html,.yaml,.yml,.docx,.xlsx,.pptx,.pdf,image/png,image/jpeg,image/webp,image/gif"
const OFFICE_FILE_RE = /\.(docx|xlsx|pptx|pdf)$/i
const MAX_TEXT_FILE_BYTES = 128 * 1024
const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024
const MAX_OFFICE_FILE_BYTES = 20 * 1024 * 1024

/** 将前端附件引用列表转换为后端 SendMessageRequest 的结构化 attachments 载荷。 */
function toMessageAttachments(
  references: readonly AgentReference[]
): ChatMessageAttachment[] {
  return references.map((ref) =>
    ref.kind === "page"
      ? {
          kind: ref.appId ? "app" : "page",
          appId: ref.appId,
          name: ref.name,
          href: ref.href,
        }
      : {
          kind: "file",
          name: ref.name,
          ...(ref.workspacePath
            ? { path: ref.workspacePath, sha256: ref.sha256 }
            : {}),
          ...(ref.mediaType ? { mediaType: ref.mediaType } : {}),
          ...(!ref.workspacePath && ref.content
            ? { content: ref.content }
            : {}),
          ...(typeof ref.size === "number" ? { size: ref.size } : {}),
        }
  )
}

/** 读取图片文件为 Data URL，用于在输入框上方直接展示缩略图预览。 */
function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("图片读取失败，请重新添加"))
    reader.onerror = () => reject(new Error("图片读取失败，请重新添加"))
    reader.readAsDataURL(file)
  })
}

/** 提取光标前正在输入的 @ 引用片段，便于即时过滤工作台视图。 */
function detectMentionTrigger(
  text: string,
  cursor: number
): { start: number; end: number; query: string } | null {
  const before = text.slice(0, cursor)
  const match = /(?:^|[\s\n])@([^\s@]{0,32})$/.exec(before)
  if (!match) return null
  const query = match[1] ?? ""
  return {
    start: cursor - query.length - 1,
    end: cursor,
    query,
  }
}

/** 顶部附件与 @ 引用卡片：支持图片缩略图、文本文件预览和视图链接。 */
function ComposerAttachmentChip({
  reference,
  reduced,
  onPreview,
  onRemove,
}: {
  reference: AgentReference
  reduced: boolean
  onPreview: (reference: AgentReference) => void
  onRemove: (id: string) => void
}) {
  const isImage =
    reference.kind === "file" &&
    Boolean(reference.mediaType?.startsWith("image/") && reference.previewUrl)
  const kind =
    reference.kind === "page" && reference.appId
      ? mentionKind(reference.appId)
      : MENTION_KIND.APP
  const PageIcon =
    reference.kind !== "page"
      ? FileTextIcon
      : kind === MENTION_KIND.APP
        ? (AGENT_PAGE_ICONS[reference.href] ?? LinkIcon)
        : MENTION_KIND_ICONS[kind]

  return (
    <motion.li
      layout={reduced ? false : "position"}
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={
        reduced
          ? { opacity: 0, transition: { duration: 0 } }
          : {
              opacity: 0,
              scale: 0.94,
              transition: { duration: motionTokens.duration.exit },
            }
      }
      transition={reduced ? { duration: 0 } : motionTokens.spring.snappy}
      className={styles.chip}
    >
      {reference.kind === "page" ? (
        <Link to={reference.href} className={styles.chipTrigger}>
          <span className={styles.chipGlyph} aria-hidden="true">
            <PageIcon className="size-4" />
          </span>
          <span className={styles.chipText}>
            <span className={styles.chipName}>{reference.name}</span>
            <span className={styles.chipMeta}>工作台视图</span>
          </span>
        </Link>
      ) : (
        <button
          type="button"
          className={styles.chipTrigger}
          onClick={() => onPreview(reference)}
        >
          {isImage && reference.previewUrl ? (
            <img
              src={reference.previewUrl}
              alt={reference.name}
              className={styles.chipThumb}
            />
          ) : (
            <span className={styles.chipGlyph} aria-hidden="true">
              <FileTextIcon className="size-4" />
            </span>
          )}
          <span className={styles.chipText}>
            <span className={styles.chipName}>{reference.name}</span>
            <span className={styles.chipMeta}>
              {isImage ? "图片预览" : "点击查看内容"}
            </span>
          </span>
        </button>
      )}
      <button
        type="button"
        className={styles.chipRemove}
        aria-label={`移除引用 ${reference.name}`}
        onClick={() => onRemove(reference.id)}
      >
        <XIcon aria-hidden="true" className="size-3.5" />
      </button>
    </motion.li>
  )
}

/** Arc 风格发送/停止按钮：就绪时高亮箭头，生成中形变为带旋转进度环的停止方块。 */
function ArcSendButton({
  generating,
  canSend,
  disabled,
  reduced,
  onSend,
  onStop,
}: {
  generating: boolean
  canSend: boolean
  disabled: boolean
  reduced: boolean
  onSend: () => void
  onStop: () => void
}) {
  const state = generating
    ? "generating"
    : canSend && !disabled
      ? "ready"
      : "empty"
  const label = generating ? "停止生成" : "发送消息"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <motion.button
            type="button"
            className={styles.sendBtn}
            data-state={state}
            aria-label={label}
            aria-disabled={state === "empty" || undefined}
            whileTap={
              state !== "empty" && !reduced ? { scale: 0.92 } : undefined
            }
            transition={motionTokens.spring.snappy}
            onClick={() => {
              if (generating) onStop()
              else if (state === "ready") onSend()
            }}
          />
        }
      >
        <svg
          className={styles.sendRing}
          data-spin={generating && !reduced ? "" : undefined}
          viewBox="0 0 38 38"
          aria-hidden="true"
        >
          <motion.circle
            className={styles.sendTrack}
            cx="19"
            cy="19"
            r="17.5"
            initial={false}
            animate={{ opacity: generating ? 1 : 0 }}
            transition={{
              duration: reduced ? 0 : motionTokens.duration.standard,
            }}
          />
          <motion.circle
            className={styles.sendArc}
            cx="19"
            cy="19"
            r="17.5"
            pathLength={1}
            strokeDasharray="1 1"
            initial={false}
            animate={{
              strokeDashoffset: generating ? 0.68 : 1,
              opacity: generating ? 1 : 0,
            }}
            transition={{
              duration: reduced ? 0 : motionTokens.duration.standard,
            }}
          />
        </svg>
        <AnimatePresence mode="popLayout" initial={false}>
          {generating ? (
            <motion.span
              key="stop"
              className={styles.sendGlyph}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={
                reduced
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      scale: 0.7,
                      transition: { duration: motionTokens.duration.exit },
                    }
              }
              transition={
                reduced ? { duration: 0 } : motionTokens.spring.snappy
              }
            >
              <span className={styles.stopSquare} />
            </motion.span>
          ) : (
            <motion.span
              key="arrow"
              className={styles.sendGlyph}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={
                reduced
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      y: -4,
                      transition: { duration: motionTokens.duration.exit },
                    }
              }
              transition={
                reduced ? { duration: 0 } : motionTokens.spring.snappy
              }
            >
              <ArrowUpIcon aria-hidden="true" className="size-4" />
            </motion.span>
          )}
        </AnimatePresence>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

type SendOptions = {
  clearDraft?: boolean
  planMode?: boolean
  planRunId?: string
}

/** Arc 双层 AI 对话输入工作台：上层主卡片承载附件预览、输入、上传/@/审批/模型/发送，下层融合托盘承载工作区与快捷视图。 */
export function AgentComposer({
  onPreview,
  inputRef,
  executionPlan,
}: {
  onPreview: (reference: AgentReference) => void
  inputRef?: Ref<HTMLTextAreaElement>
  executionPlan?: {
    id: string
    steps: readonly AgentPlanStep[]
    goal?: string
    footerActivity?: ReactNode
    collapsedSummary?: string
  }
}) {
  const {
    active,
    mentionApps,
    activeRun,
    creating,
    dispatch,
    live,
    newSession,
    resolvedWorkspaceId,
  } = useAgentWorkspace()
  const location = useLocation()
  const navigate = useNavigate()
  const reduced = Boolean(useReducedMotion())
  const inputId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pendingImports = useRef(0)
  const pendingUploadFiles = useRef(new Map<string, File>())
  const dragDepth = useRef(0)
  const wasGeneratingRef = useRef(false)
  const manualStopRef = useRef(false)
  const steeringItemIdRef = useRef<string | null>(null)
  const sendRef = useRef<(text: string, options?: SendOptions) => void>(
    () => {}
  )
  const [dismissedPlanId, setDismissedPlanId] = useState<string | null>(null)
  const [reading, setReading] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [mentionTrigger, setMentionTrigger] = useState<{
    start: number
    end: number
    query: string
  } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [steeringState, setSteeringState] = useState<{
    sessionId: string
    itemId: string
  } | null>(null)

  const sessionId = active?.id ?? ""
  const rawSteerQueue = active?.steerQueue
  const steerQueue = useMemo(() => rawSteerQueue ?? [], [rawSteerQueue])
  const generating = active
    ? active.saved
      ? Boolean(live.activeRun)
      : Boolean(activeRun)
    : false
  const planning = live.sessionId === sessionId && live.activeRun?.planMode
  const pendingPlanId =
    active?.saved && live.sessionId === sessionId ? live.pendingPlanRunId : null
  const steeringId =
    generating && steeringState?.sessionId === sessionId
      ? steeringState.itemId
      : null

  /** 普通聊天、规划与确认共用发送入口，发送前自动去除首尾空白并随消息上传/附带当前引用附件。 */
  const sendMessageText = async (text: string, options?: SendOptions) => {
    const clearDraft = options?.clearDraft ?? true
    const attachedReferences = clearDraft ? (active?.references ?? []) : []
    const trimmed = text.trim()
    if (!active || (!trimmed && attachedReferences.length === 0)) return false
    if (reading > 0) {
      toast.info("文件正在上传或读取，请稍候")
      return false
    }
    if (active.saved && (live.sending || live.activeRun)) return false
    if (!active.saved && (activeRun || creating)) {
      toast.info("请先等待当前任务完成")
      return false
    }
    const selectedModel =
      live.models.find((model) => model.id === active.model) ?? live.models[0]
    const modelId = selectedModel?.id
    if (!modelId) {
      toast.error("请先在 Agent 设置中配置并验证可用模型")
      return false
    }

    if (!active.saved && !resolvedWorkspaceId) {
      toast.info("请先选择或创建工作区")
      return false
    }

    // 发送前补传尚未上传到工作区的本地暂存文件（如先选文件后切工作区的场景）。
    let resolvedReferences = attachedReferences
    if (attachedReferences.length > 0 && resolvedWorkspaceId) {
      try {
        resolvedReferences = await Promise.all(
          attachedReferences.map(async (ref) => {
            if (ref.kind !== "file") return ref
            const pendingFile = pendingUploadFiles.current.get(ref.id)
            if (!pendingFile) return ref
            const uploaded = await workspaceApi.uploadFile(
              resolvedWorkspaceId,
              pendingFile
            )
            return {
              ...ref,
              name: uploaded.name,
              workspacePath: uploaded.path,
              sha256: uploaded.sha256,
              size: uploaded.size,
              mediaType: uploaded.mediaType || ref.mediaType,
            }
          })
        )
      } catch (cause) {
        toast.error(
          cause instanceof Error ? cause.message : "附件上传失败，请重试"
        )
        return false
      }
    } else if (
      attachedReferences.some(
        (ref) => ref.kind === "file" && !ref.workspacePath && !ref.content
      )
    ) {
      toast.error("图片和 Office/PDF 附件需要先选择一个工作区才能上传给 Agent")
      return false
    }

    const attachments = toMessageAttachments(resolvedReferences)
    const planMode = options?.planMode ?? Boolean(active.planMode)
    const approvalMode = active.approvalMode ?? "ask"
    const reasoningEffort = snapReasoningEffort(
      selectedModel?.reasoning,
      active.reasoningEffort
    )
    const discardPlan =
      !planMode &&
      !options?.planRunId &&
      pendingPlanId !== null &&
      pendingPlanId === dismissedPlanId
    const planRunId =
      options?.planRunId ??
      (discardPlan || planMode ? (pendingPlanId ?? undefined) : undefined)
    const runOptions = {
      ...(attachments.length > 0 ? { attachments } : {}),
      approvalMode,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(planMode ? { planMode } : {}),
      planRunId,
      ...(discardPlan ? { discardPlan } : {}),
    }
    if (clearDraft) {
      dispatch({ type: "draft", id: active.id, value: "" })
      if (attachedReferences.length > 0) {
        dispatch({ type: "clearReferences", id: active.id })
      }
    }
    if (active.saved) {
      const accepted = await live.send(modelId, trimmed, undefined, runOptions)
      if (accepted)
        for (const reference of resolvedReferences)
          pendingUploadFiles.current.delete(reference.id)
      if (!accepted && clearDraft) {
        dispatch({ type: "draft", id: active.id, value: trimmed })
        if (resolvedReferences.length > 0) {
          dispatch({
            type: "restoreReferences",
            id: active.id,
            references: resolvedReferences,
          })
        }
      }
      return accepted
    }

    const createdId = await newSession()
    if (!createdId) {
      if (clearDraft) {
        dispatch({ type: "draft", id: active.id, value: trimmed })
        if (resolvedReferences.length > 0) {
          dispatch({
            type: "restoreReferences",
            id: active.id,
            references: resolvedReferences,
          })
        }
      }
      return false
    }
    dispatch({ type: "model", id: createdId, value: modelId })
    dispatch({ type: "approvalMode", id: createdId, value: approvalMode })
    if (reasoningEffort) {
      dispatch({ type: "reasoning", id: createdId, value: reasoningEffort })
    }
    dispatch({ type: "planMode", id: createdId, value: planMode })
    if (location.pathname === "/agent") {
      navigate(`/agent/chat/${createdId}`, { replace: true })
    }
    const accepted = await live.send(modelId, trimmed, createdId, runOptions)
    if (accepted)
      for (const reference of resolvedReferences)
        pendingUploadFiles.current.delete(reference.id)
    if (!accepted && clearDraft) {
      dispatch({ type: "draft", id: createdId, value: trimmed })
      if (resolvedReferences.length > 0) {
        dispatch({
          type: "restoreReferences",
          id: createdId,
          references: resolvedReferences,
        })
      }
    }
    return accepted
  }

  useEffect(() => {
    sendRef.current = sendMessageText
  })

  // 切换会话时重置运行与手动停止标记，防止误触发其他会话的队列自动发送。
  useEffect(() => {
    wasGeneratingRef.current = false
    manualStopRef.current = false
    steeringItemIdRef.current = null
  }, [sessionId])

  // 当运行自然结束或由 Steer 触发取消完成后，自动出队发送下一条引导消息。
  useEffect(() => {
    if (!sessionId) return
    const wasGenerating = wasGeneratingRef.current
    wasGeneratingRef.current = generating
    if (!wasGenerating || generating || live.sending) return
    const pendingSteerId = steeringItemIdRef.current
    steeringItemIdRef.current = null
    if (manualStopRef.current && !pendingSteerId) {
      manualStopRef.current = false
      return
    }
    manualStopRef.current = false
    const target =
      (pendingSteerId
        ? steerQueue.find((item) => item.id === pendingSteerId)
        : undefined) ?? steerQueue[0]
    if (!target) return
    dispatch({ type: "steerRemove", id: sessionId, itemId: target.id })
    sendRef.current(target.text, { clearDraft: false })
  }, [dispatch, generating, live.sending, sessionId, steerQueue])

  if (!active) return null

  const atLimit = active.references.length + reading >= 8
  const canSend =
    Boolean(active.draft.trim() || active.references.length > 0) &&
    reading === 0
  const liveBlocked = Boolean(
    active.saved &&
    (live.loading ||
      live.modelsLoading ||
      !live.models.length ||
      (live.sending && !live.activeRun))
  )

  /** 异步读取并上传文件到当前工作区 uploads/：支持图片缩略图、Office/PDF 与文本代码文件。 */
  const importFiles = (files: File[]) => {
    if (!files.length) return
    const sessionId = active.id
    // Draft uploads are staged until send because the workspace can still change.
    const targetWorkspaceId = active.saved ? resolvedWorkspaceId : undefined
    const selected = files.slice(
      0,
      Math.max(0, 8 - active.references.length - pendingImports.current)
    )
    setFileError(
      selected.length < files.length
        ? "最多添加 8 个引用，请先移除不需要的引用"
        : null
    )
    pendingImports.current += selected.length
    setReading(pendingImports.current)
    void Promise.all(
      selected.map(async (file) => {
        try {
          const refId = crypto.randomUUID()
          if (file.type.startsWith("image/")) {
            if (file.size > MAX_IMAGE_FILE_BYTES)
              throw new Error("请选择不超过 10 MB 的图片文件")
            const previewUrl = await readFileAsDataUrl(file)
            let workspacePath: string | undefined
            let sha256: string | undefined
            if (targetWorkspaceId) {
              const uploaded = await workspaceApi.uploadFile(
                targetWorkspaceId,
                file
              )
              workspacePath = uploaded.path
              sha256 = uploaded.sha256
            } else {
              pendingUploadFiles.current.set(refId, file)
            }
            dispatch({
              type: "attach",
              id: sessionId,
              reference: {
                id: refId,
                kind: "file",
                name: file.name.slice(0, 200),
                content: "",
                mediaType: file.type,
                previewUrl,
                workspacePath,
                sha256,
                size: file.size,
              },
            })
            return
          }
          if (OFFICE_FILE_RE.test(file.name)) {
            if (file.size > MAX_OFFICE_FILE_BYTES)
              throw new Error("请选择不超过 20 MB 的 Office 或 PDF 文件")
            let workspacePath: string | undefined
            let sha256: string | undefined
            if (targetWorkspaceId) {
              const uploaded = await workspaceApi.uploadFile(
                targetWorkspaceId,
                file
              )
              workspacePath = uploaded.path
              sha256 = uploaded.sha256
            } else {
              pendingUploadFiles.current.set(refId, file)
            }
            dispatch({
              type: "attach",
              id: sessionId,
              reference: {
                id: refId,
                kind: "file",
                name: file.name.slice(0, 200),
                content: "",
                mediaType: file.type || "application/octet-stream",
                workspacePath,
                sha256,
                size: file.size,
              },
            })
            return
          }
          if (file.size > MAX_TEXT_FILE_BYTES)
            throw new Error("请选择不超过 128 KB 的文本或代码文件")
          const content = await file.text()
          if (content.length > 40000 || content.includes("\u0000"))
            throw new Error(
              "请选择不超过 4 万字符的文本文件，或上传支持的图片/Office/PDF 文件"
            )
          let workspacePath: string | undefined
          let sha256: string | undefined
          if (targetWorkspaceId) {
            const uploaded = await workspaceApi.uploadFile(
              targetWorkspaceId,
              file
            )
            workspacePath = uploaded.path
            sha256 = uploaded.sha256
          } else {
            pendingUploadFiles.current.set(refId, file)
          }
          dispatch({
            type: "attach",
            id: sessionId,
            reference: {
              id: refId,
              kind: "file",
              name: file.name.slice(0, 200),
              content,
              mediaType: file.type || "text/plain",
              workspacePath,
              sha256,
              size: file.size,
            },
          })
        } catch (error) {
          setFileError(
            error instanceof Error ? error.message : "文件上传失败，请重新添加"
          )
        } finally {
          pendingImports.current -= 1
          setReading(pendingImports.current)
        }
      })
    )
  }

  /** 引用经过目录解析的应用，移除输入框里的 @ 查询。 */
  const handleSelectMention = (page: MentionCandidate) => {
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
    if (mentionTrigger) {
      const nextDraft =
        active.draft.slice(0, mentionTrigger.start) +
        active.draft.slice(mentionTrigger.end)
      dispatch({ type: "draft", id: active.id, value: nextDraft })
    }
    setMentionOpen(false)
    setMentionTrigger(null)
    setMentionIndex(0)
  }

  const handleTextareaChange = (
    value: string,
    selectionStart: number | null
  ) => {
    dispatch({ type: "draft", id: active.id, value })
    const cursor = selectionStart ?? value.length
    const trigger = detectMentionTrigger(value, cursor)
    if (trigger) {
      setMentionTrigger(trigger)
      setMentionIndex(0)
      setMentionOpen(true)
    } else if (mentionTrigger) {
      setMentionTrigger(null)
      setMentionOpen(false)
    }
  }

  /** 将运行中的输入加入 Steer 引导队列。 */
  const enqueueSteer = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    if (steerQueue.length >= 5) {
      toast.info("最多排队 5 条引导指令")
      return
    }
    if (planning) dispatch({ type: "planMode", id: active.id, value: true })
    dispatch({
      type: "steerEnqueue",
      id: active.id,
      item: { id: crypto.randomUUID(), text: trimmed },
    })
  }

  /** 立即中断当前步骤并按引导指令继续；实时会话先取消当前运行再自动续发。 */
  const steerImmediately = (text: string, itemId?: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    if (active.saved) {
      if (!live.activeRun) {
        if (itemId) dispatch({ type: "steerRemove", id: active.id, itemId })
        sendMessageText(trimmed, { clearDraft: !itemId })
        return
      }
      const targetId = itemId ?? crypto.randomUUID()
      if (!itemId) {
        if (steerQueue.length >= 5) {
          toast.info("最多排队 5 条引导指令")
          return
        }
        dispatch({
          type: "steerEnqueue",
          id: active.id,
          item: { id: targetId, text: trimmed },
        })
      }
      steeringItemIdRef.current = targetId
      if (planning) dispatch({ type: "planMode", id: active.id, value: true })
      setSteeringState({ sessionId: active.id, itemId: targetId })
      void live.cancel()
      return
    }
    toast.info("请先新建会话以接入后端对话")
  }

  const handleSteerItem = (item: AgentSteerItem) => {
    if (generating) {
      steerImmediately(item.text, item.id)
      return
    }
    dispatch({ type: "steerRemove", id: active.id, itemId: item.id })
    sendMessageText(item.text, { clearDraft: false })
  }

  const handleEditSteerItem = (itemId: string) => {
    dispatch({ type: "steerEdit", id: active.id, itemId })
    requestAnimationFrame(() => document.getElementById(inputId)?.focus())
  }

  const handleRemoveSteerItem = (itemId: string) => {
    if (steeringItemIdRef.current === itemId) steeringItemIdRef.current = null
    if (steeringState?.itemId === itemId) setSteeringState(null)
    dispatch({ type: "steerRemove", id: active.id, itemId })
  }

  const submitCurrentDraft = () => void sendMessageText(active.draft)

  /** 确认与修订绑定后端已保存的计划版本。 */
  const implementPlan = async () => {
    if (!pendingPlanId) return
    const accepted = await sendMessageText("确认执行此计划", {
      clearDraft: false,
      planMode: false,
      planRunId: pendingPlanId,
    })
    if (accepted) dispatch({ type: "planMode", id: active.id, value: false })
  }

  const revisePlan = (feedback: string) => {
    if (!pendingPlanId) return Promise.resolve(false)
    return sendMessageText(feedback, {
      clearDraft: false,
      planMode: true,
      planRunId: pendingPlanId,
    })
  }

  const handleStop = () => {
    manualStopRef.current = true
    steeringItemIdRef.current = null
    setSteeringState(null)
    if (active.saved) {
      void live.cancel()
    }
  }

  /** 键盘选择与 @ 浮层使用同一份候选列表。 */
  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen) {
      const candidates = filterMentionPages(
        mentionTrigger?.query ?? "",
        mentionApps
      )
      if (event.key === "Escape") {
        event.preventDefault()
        setMentionOpen(false)
        setMentionTrigger(null)
        return
      }
      if (candidates.length) {
        if (event.key === "ArrowDown") {
          event.preventDefault()
          setMentionIndex((index) => (index + 1) % candidates.length)
          return
        }
        if (event.key === "ArrowUp") {
          event.preventDefault()
          setMentionIndex(
            (index) => (index - 1 + candidates.length) % candidates.length
          )
          return
        }
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault()
          const chosen = candidates[mentionIndex] ?? candidates[0]
          if (chosen) handleSelectMention(chosen)
          return
        }
      }
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      if (!canSend || liveBlocked) return
      if (generating) {
        if (event.metaKey || event.ctrlKey) steerImmediately(active.draft)
        else enqueueSteer(active.draft)
        return
      }
      submitCurrentDraft()
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length > 0) {
      event.preventDefault()
      importFiles(files)
    }
  }

  const hasDraggedFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer.types).includes("Files")

  const dragHandlers = {
    onDragEnter: (event: DragEvent) => {
      if (!hasDraggedFiles(event)) return
      event.preventDefault()
      dragDepth.current += 1
      setDragging(true)
    },
    onDragOver: (event: DragEvent) => {
      if (!hasDraggedFiles(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = "copy"
    },
    onDragLeave: (event: DragEvent) => {
      if (!hasDraggedFiles(event)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      if (!hasDraggedFiles(event)) return
      event.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      importFiles(Array.from(event.dataTransfer.files))
    },
  }

  const planMode = generating ? Boolean(planning) : Boolean(active.planMode)
  const showPlanConfirm =
    pendingPlanId !== null && pendingPlanId !== dismissedPlanId && !generating

  const togglePlanMode = () => {
    if (!planMode && pendingPlanId) setDismissedPlanId(null)
    dispatch({ type: "planMode", id: active.id, value: !planMode })
  }

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <AnimatePresence initial={false}>
        {executionPlan && (
          <motion.div
            key={`plan-progress-${executionPlan.id}`}
            className="flex min-h-0 flex-col"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    y: 4,
                    transition: { duration: motionTokens.duration.exit },
                  }
            }
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
          >
            <AgentPlan
              steps={executionPlan.steps}
              goal={executionPlan.goal}
              footerActivity={executionPlan.footerActivity}
              collapsedSummary={executionPlan.collapsedSummary}
            />
          </motion.div>
        )}
      </AnimatePresence>
      {showPlanConfirm ? (
        <AgentPlanConfirm
          key={pendingPlanId ?? ""}
          disabled={liveBlocked || live.sending}
          onImplement={() => void implementPlan()}
          onRevise={revisePlan}
          onSkip={() => {
            setDismissedPlanId(pendingPlanId)
            dispatch({ type: "planMode", id: active.id, value: false })
          }}
        />
      ) : (
        <div className={styles.composerGroup}>
          <div
            className={styles.shell}
            data-has-queue={steerQueue.length > 0 ? "true" : undefined}
            {...dragHandlers}
          >
            <AgentSteerQueue
              items={steerQueue}
              generating={generating}
              steeringId={steeringId}
              onSteerNow={handleSteerItem}
              onEdit={handleEditSteerItem}
              onRemove={handleRemoveSteerItem}
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_FILES}
              aria-label="上传文件"
              className="hidden"
              onChange={(event) => {
                importFiles(Array.from(event.target.files ?? []))
                event.target.value = ""
              }}
            />

            <div className={styles.card}>
              <AnimatePresence initial={false}>
                {active.references.length > 0 && (
                  <motion.div
                    key="attachments"
                    className={styles.attachmentsClip}
                    initial={
                      reduced ? { opacity: 0 } : { opacity: 0, height: 0 }
                    }
                    animate={{ opacity: 1, height: "auto" }}
                    exit={
                      reduced
                        ? { opacity: 0, transition: { duration: 0 } }
                        : {
                            opacity: 0,
                            height: 0,
                            transition: {
                              duration: motionTokens.duration.exit,
                            },
                          }
                    }
                    transition={
                      reduced ? { duration: 0 } : motionTokens.spring.smooth
                    }
                  >
                    <ul
                      className={styles.attachmentsList}
                      aria-label="已上传文件与引用"
                    >
                      <AnimatePresence initial={false} mode="popLayout">
                        {active.references.map((reference) => (
                          <ComposerAttachmentChip
                            key={reference.id}
                            reference={reference}
                            reduced={reduced}
                            onPreview={onPreview}
                            onRemove={(referenceId) =>
                              dispatch({
                                type: "detach",
                                id: active.id,
                                referenceId,
                              })
                            }
                          />
                        ))}
                      </AnimatePresence>
                    </ul>
                  </motion.div>
                )}
              </AnimatePresence>

              <label htmlFor={inputId} className="sr-only">
                发送给 Agent 的消息
              </label>
              <textarea
                ref={inputRef}
                id={inputId}
                rows={2}
                value={active.draft}
                maxLength={8000}
                className={styles.textarea}
                onChange={(event) =>
                  handleTextareaChange(
                    event.target.value,
                    event.currentTarget.selectionStart
                  )
                }
                onKeyDown={handleTextareaKeyDown}
                onPaste={handlePaste}
                placeholder={
                  generating
                    ? "输入引导指令，Enter 加入队列，⌘Enter 立即引导…"
                    : active.messages.length
                      ? "补充要求，输入 @ 引用应用，或拖入文件…"
                      : "输入消息，使用 @ 引用应用或上传文件…"
                }
              />

              <div className={styles.toolbar}>
                <div className={styles.toolGroup}>
                  <AgentComposerPlusMenu
                    uploadDisabled={atLimit}
                    planMode={planMode}
                    planDisabled={generating || live.sending}
                    onUploadFile={() => fileInputRef.current?.click()}
                    onTogglePlanMode={togglePlanMode}
                  />

                  <AgentMentionPopover
                    open={mentionOpen}
                    onOpenChange={(open) => {
                      setMentionOpen(open)
                      if (!open) setMentionTrigger(null)
                    }}
                    query={mentionTrigger?.query ?? ""}
                    activeIndex={mentionIndex}
                    onActiveIndexChange={setMentionIndex}
                    references={active.references}
                    disabled={atLimit}
                    onSelectPage={handleSelectMention}
                    onUploadFile={() => fileInputRef.current?.click()}
                  />

                  <AgentApprovalPicker />

                  <AnimatePresence initial={false}>
                    {planMode && (
                      <motion.div
                        key="plan-mode-active"
                        initial={
                          reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94 }
                        }
                        animate={{ opacity: 1, scale: 1 }}
                        exit={
                          reduced
                            ? { opacity: 0, transition: { duration: 0 } }
                            : {
                                opacity: 0,
                                scale: 0.94,
                                transition: {
                                  duration: motionTokens.duration.exit,
                                },
                              }
                        }
                        transition={
                          reduced ? { duration: 0 } : motionTokens.spring.snappy
                        }
                      >
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                className={styles.pillBtn}
                                disabled={generating || live.sending}
                                aria-pressed={true}
                                aria-label="关闭计划模式"
                                onClick={togglePlanMode}
                              />
                            }
                          >
                            <ListChecksIcon
                              aria-hidden="true"
                              className="size-4 shrink-0"
                            />
                            <span>计划模式</span>
                            <XIcon
                              aria-hidden="true"
                              className="size-3.5 shrink-0 opacity-65"
                            />
                          </TooltipTrigger>
                          <TooltipContent side="top">
                            点击关闭计划模式
                          </TooltipContent>
                        </Tooltip>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div className={styles.toolGroup}>
                  <AgentContextUsage />
                  <AgentModelPicker />
                  <AnimatePresence initial={false}>
                    {generating && canSend && (
                      <motion.div
                        key="steer-submit"
                        initial={
                          reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }
                        }
                        animate={{ opacity: 1, scale: 1 }}
                        exit={
                          reduced
                            ? { opacity: 0, transition: { duration: 0 } }
                            : {
                                opacity: 0,
                                scale: 0.92,
                                transition: {
                                  duration: motionTokens.duration.exit,
                                },
                              }
                        }
                        transition={
                          reduced ? { duration: 0 } : motionTokens.spring.snappy
                        }
                      >
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                className={styles.steerSubmitBtn}
                                disabled={liveBlocked}
                                onClick={() => enqueueSteer(active.draft)}
                              />
                            }
                          >
                            <CornerDownRightIcon
                              aria-hidden="true"
                              className="size-3.5"
                            />
                            <span>排队</span>
                          </TooltipTrigger>
                          <TooltipContent side="top">
                            Enter 加入队列 · ⌘Enter 立即引导
                          </TooltipContent>
                        </Tooltip>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <ArcSendButton
                    generating={generating}
                    canSend={canSend}
                    disabled={liveBlocked}
                    reduced={reduced}
                    onSend={submitCurrentDraft}
                    onStop={handleStop}
                  />
                </div>
              </div>
            </div>

            <AgentComposerTray />

            <AnimatePresence>
              {dragging && (
                <motion.div
                  key="drop"
                  className={styles.dropOverlay}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: motionTokens.duration.fast }}
                >
                  <motion.div
                    className="flex flex-col items-center gap-1 text-center"
                    initial={reduced ? false : { y: 6 }}
                    animate={{ y: 0 }}
                    transition={
                      reduced ? { duration: 0 } : motionTokens.spring.snappy
                    }
                  >
                    <UploadIcon
                      aria-hidden="true"
                      className="size-5 text-muted-foreground"
                    />
                    <span className="text-sm font-medium text-foreground">
                      松开以添加文件
                    </span>
                    <span className="text-xs text-muted-foreground">
                      支持文本、代码及图片，自动显示在上方预览
                    </span>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {reading > 0 && (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          正在读取文件…
        </p>
      )}
      {fileError && (
        <p role="alert" className="px-1 text-xs text-destructive">
          {fileError}
        </p>
      )}
      {active.saved && live.modelsError && (
        <div
          role="alert"
          className="flex items-center gap-2 px-1 text-xs text-destructive"
        >
          <span>{live.modelsError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={live.retryModels}
          >
            重试
          </Button>
        </div>
      )}
      {active.saved &&
        !live.modelsLoading &&
        !live.modelsError &&
        !live.models.length && (
          <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
            <span>暂无可用模型</span>
            <Link
              to="/agent/settings/models"
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              配置模型
            </Link>
          </div>
        )}
    </div>
  )
}
