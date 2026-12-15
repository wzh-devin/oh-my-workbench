import { useEffect, useState } from "react"
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  LightbulbIcon,
  Maximize2Icon,
  Minimize2Icon,
  PencilIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { AgentMarkdown } from "./agent-markdown"
import { AgentMessageActions } from "./agent-message-actions"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import type { AgentMessage, AgentReference } from "../../model/agent-state"

type PlanPayload = NonNullable<AgentMessage["plan"]>

/** 将计划结构格式化为标准 Markdown 文档，供预览、复制、下载与编辑共用。 */
function formatPlanMarkdown(plan: PlanPayload): string {
  if (plan.markdown?.trim()) return plan.markdown
  return [
    `# ${plan.title}`,
    "",
    plan.summary,
    "",
    "## 执行步骤",
    "",
    ...plan.steps.map((step, index) => `${index + 1}. ${step}`),
  ].join("\n")
}

/** 从编辑后的 Markdown 中提取标题与步骤，保持卡片摘要与完整文档一致。 */
export function parsePlanMarkdown(
  markdown: string,
  fallback: PlanPayload
): PlanPayload {
  const lines = markdown.split(/\r?\n/)
  const headingLine = lines.find((line) => /^#\s+/.test(line.trim()))
  const title = headingLine
    ? headingLine.trim().replace(/^#\s+/, "").slice(0, 200)
    : fallback.title
  const steps = lines
    .map((line) => line.trim())
    .filter((line) => /^(?:\d+\.|[-*])\s+/.test(line))
    .map((line) => line.replace(/^(?:\d+\.|[-*])\s+/, "").slice(0, 200))
    .slice(0, 12)
  return {
    title,
    summary: fallback.summary,
    steps: steps.length ? steps : fallback.steps,
    markdown: markdown.slice(0, 40000),
  }
}

type PlanCardProps = {
  message: AgentMessage
  onPreview: (reference: AgentReference) => void
} & (
  { plan: PlanPayload; markdown?: never } | { markdown: string; plan?: never }
)

/** 对话流共用计划卡片，服务端计划使用保存的 Markdown，修订交给计划确认区。 */
export function AgentPlanMessageCard({
  message,
  plan,
  markdown: savedMarkdown,
  onPreview,
}: PlanCardProps) {
  const { active, dispatch, documentOpen, setDocumentOpen, previewReference } =
    useAgentWorkspace()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  if (!active) return null

  const markdown = plan ? formatPlanMarkdown(plan) : savedMarkdown
  const heading = markdown.match(
    /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m
  )?.[1]
  const title = plan?.title ?? (heading?.slice(0, 200) || "计划")
  const planRefId = `plan:${message.id}`
  const isPlanOpen = documentOpen && previewReference?.id === planRefId

  const togglePreview = () => {
    if (isPlanOpen) {
      setDocumentOpen(false)
      return
    }
    onPreview({
      id: planRefId,
      kind: "file",
      name: `${title}.md`,
      content: markdown,
    })
  }

  const startEdit = () => {
    setDraft(markdown)
    setEditing(true)
  }

  const saveEdit = () => {
    const trimmed = draft.trim()
    if (!trimmed || !plan) return
    const nextPlan = parsePlanMarkdown(trimmed, plan)
    dispatch({
      type: "updatePlan",
      id: active.id,
      messageId: message.id,
      plan: nextPlan,
    })
    if (isPlanOpen) {
      onPreview({
        id: planRefId,
        kind: "file",
        name: `${nextPlan.title}.md`,
        content: formatPlanMarkdown(nextPlan),
      })
    }
    setEditing(false)
  }

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdown)
      setCopied(true)
    } catch {
      toast.error("复制失败，请重试")
    }
  }

  const downloadMarkdown = () => {
    const url = URL.createObjectURL(
      new Blob([markdown], { type: "text/markdown;charset=utf-8" })
    )
    const anchor = window.document.createElement("a")
    anchor.href = url
    anchor.download = `${title}.md`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <article
        aria-label={title}
        className="flex w-full flex-col gap-4 rounded-2xl border border-border bg-card px-5 py-4 transition-colors hover:border-foreground/15"
      >
        {/* 顶部轻量元信息与图标工具条 */}
        <div className="flex items-center justify-between gap-2 text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium">
            <LightbulbIcon aria-hidden="true" className="size-3.5" />
            计划
          </span>

          <div className="flex items-center gap-0.5">
            {plan && !editing && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="编辑计划"
                      onClick={startEdit}
                    />
                  }
                >
                  <PencilIcon aria-hidden="true" className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="top">编辑计划</TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="下载 Markdown"
                    onClick={downloadMarkdown}
                  />
                }
              >
                <DownloadIcon aria-hidden="true" className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent side="top">下载 .md</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={copied ? "已复制计划" : "复制计划"}
                    onClick={() => void copyMarkdown()}
                  />
                }
              >
                {copied ? (
                  <CheckIcon aria-hidden="true" className="size-3.5" />
                ) : (
                  <CopyIcon aria-hidden="true" className="size-3.5" />
                )}
              </TooltipTrigger>
              <TooltipContent side="top">
                {copied ? "已复制" : "复制内容"}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={
                      isPlanOpen ? "收起计划文档" : "放大查看计划文档"
                    }
                    onClick={togglePreview}
                  />
                }
              >
                {isPlanOpen ? (
                  <Minimize2Icon aria-hidden="true" className="size-3.5" />
                ) : (
                  <Maximize2Icon aria-hidden="true" className="size-3.5" />
                )}
              </TooltipTrigger>
              <TooltipContent side="top">
                {isPlanOpen ? "收起详情" : "放大查看"}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* 文档内容区：浏览态舒展可读，编辑态直接修改 Markdown */}
        {editing ? (
          <div className="flex flex-col gap-3">
            <textarea
              aria-label="编辑计划 Markdown 内容"
              value={draft}
              rows={8}
              maxLength={40000}
              onChange={(event) => setDraft(event.target.value)}
              className="w-full resize-y rounded-xl border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed text-foreground focus:border-foreground/25 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditing(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!draft.trim()}
                onClick={saveEdit}
              >
                保存修改
              </Button>
            </div>
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            aria-label={
              isPlanOpen ? "点击收起计划详情" : "点击展开完整计划详情"
            }
            onClick={(event) => {
              const control =
                event.target instanceof Element
                  ? event.target.closest(
                      "a, button, input, textarea, [role='button']"
                    )
                  : null
              if (!control || control === event.currentTarget) togglePreview()
            }}
            onKeyDown={(event) => {
              if (
                event.target === event.currentTarget &&
                (event.key === "Enter" || event.key === " ")
              ) {
                event.preventDefault()
                togglePreview()
              }
            }}
            className="relative max-h-56 cursor-pointer overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {!plan || plan.markdown ? (
              <div className="text-sm leading-relaxed">
                <AgentMarkdown mode="static">{markdown}</AgentMarkdown>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <h3 className="text-lg font-medium tracking-tight text-foreground">
                  {plan.title}
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {plan.summary}
                </p>
                <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-relaxed text-foreground/90">
                  {plan.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card to-transparent"
            />
          </div>
        )}
      </article>

      <AgentMessageActions
        message={message}
        text={markdown}
        allowBranch={!active.saved}
      />
    </div>
  )
}
