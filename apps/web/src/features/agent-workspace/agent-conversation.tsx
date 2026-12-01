import { useLayoutEffect, useRef } from "react"
import {
  ListTodoIcon,
  MailIcon,
  NotebookPenIcon,
  SquareCodeIcon,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Badge } from "@/components/reui/badge"
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation"
import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message"
import { Suggestion } from "@/components/ai-elements/suggestion"
import { AgentMessageActions } from "./agent-message-actions"
import { AgentComposer } from "./agent-composer"
import { AgentApproval } from "./agent-approval"
import { AgentDemoRun } from "./agent-demo-run"
import { AgentDocumentAttachment } from "./agent-document-attachment"
import { AgentAttachments } from "./agent-attachments"
import { useAgentWorkspace } from "./agent-provider"
import {
  AGENT_PAGES,
  type AgentMessage,
  type AgentReference,
} from "./agent-state"

const STARTERS = [
  {
    title: "从邮件提取待办",
    icon: MailIcon,
    prompt: "整理邮箱中需要跟进的事项，提取为待办清单，并保留邮件来源。",
    pages: [AGENT_PAGES.mail, AGENT_PAGES.todos],
  },
  {
    title: "汇总笔记与资料",
    icon: NotebookPenIcon,
    prompt:
      "结合记事本和资产中的相关资料，整理一份摘要，标明来源和待确认的问题。",
    pages: [AGENT_PAGES.notes, AGENT_PAGES.assets],
  },
  {
    title: "梳理待办优先级",
    icon: ListTodoIcon,
    prompt: "梳理当前待办，按紧急程度和依赖关系给出处理顺序。",
    pages: [AGENT_PAGES.todos],
  },
  {
    title: "检查或解释代码",
    icon: SquareCodeIcon,
    prompt: "帮我检查下面的代码，说明它的作用、潜在问题和修改建议：\n\n",
    pages: [],
  },
]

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
  const { active, dispatch, live } = useAgentWorkspace()
  const input = useRef<HTMLTextAreaElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const messages: (AgentMessage & { status?: string })[] =
    active?.saved && live.sessionId === active.id
      ? live.messages.map((message) => ({
          id: message.id,
          role: message.role,
          text: message.parts.map((part) => part.text ?? "").join("\n"),
          references: [],
          status: message.status,
        }))
      : (active?.messages ?? [])
  const count = messages.length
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

  const start = (starter: (typeof STARTERS)[number]) => {
    if (active.saved) {
      dispatch({ type: "draft", id: active.id, value: starter.prompt })
      input.current?.focus()
      return
    }
    const missing = starter.pages.filter(
      (page) =>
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
        reference: { id: crypto.randomUUID(), kind: "page", ...page },
      })
    dispatch({
      type: "model",
      id: active.id,
      value: starter.icon === SquareCodeIcon ? "demo-code" : "demo-general",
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
      <Conversation
        key={active.id}
        className={count ? "min-h-0 flex-1" : "hidden"}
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
          {messages.map((message) =>
            message.role === "user" ? (
              <Message from="user" key={message.id}>
                <MessageContent>
                  <p className="leading-relaxed break-words whitespace-pre-wrap">
                    {message.text}
                  </p>
                </MessageContent>
                <AgentAttachments
                  references={message.references}
                  onPreview={onPreview}
                  className="justify-end"
                />
              </Message>
            ) : (
              <Message from="assistant" key={message.id}>
                {message.demo ? (
                  <AgentDemoRun
                    message={message}
                    onOpenDocument={onOpenDocument}
                    onPreview={onPreview}
                  />
                ) : (
                  <>
                    <MessageContent>
                      {message.status === "pending" ||
                      message.status === "running" ? (
                        <span role="status" aria-label="正在生成回复">
                          <Spinner />
                        </span>
                      ) : (
                        <MessageResponse mode="static">
                          {message.text}
                        </MessageResponse>
                      )}
                    </MessageContent>
                    {active.saved && message.status === "failed" && (
                      <Badge variant="destructive-light">失败</Badge>
                    )}
                    {active.saved && message.status === "interrupted" && (
                      <Badge variant="warning-light">已中断</Badge>
                    )}
                    {active.saved && message.status === "cancelled" && (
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
                    {!active.saved && (
                      <AgentMessageActions
                        message={message}
                        text={message.text}
                      />
                    )}
                  </>
                )}
              </Message>
            )
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <div
        className={cn(
          "mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-6 p-4 sm:p-6",
          !count && "my-auto lg:pb-16"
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
          <h1 className="text-2xl font-semibold tracking-tight">
            有什么需要处理？
          </h1>
        )}
        <div className="flex min-w-0 flex-col gap-2">
          {!active.saved && (
            <AgentApproval
              key={`approval-${active.id}`}
              onResolve={() => input.current?.focus()}
            />
          )}
          <AgentComposer
            key={active.id}
            inputRef={input}
            onPreview={onPreview}
          />
        </div>
        {!active.saved && !count && !compact && (
          <div className="flex flex-wrap gap-2" aria-label="快捷任务">
            {STARTERS.map((starter) => (
              <Suggestion
                key={starter.title}
                suggestion={starter.prompt}
                onClick={() => start(starter)}
              >
                <starter.icon aria-hidden="true" />
                {starter.title}
              </Suggestion>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
