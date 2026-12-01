import { useState } from "react"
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
import type { ToolPart } from "@/components/ai-elements/tool"
import type { AgentReference, AgentToolCall } from "../../model/agent-state"
import { AgentFilePreview } from "../preview/agent-file-preview"
import { AgentToolResult } from "./agent-tool-result"
import styles from "../../styles/agent-chat.module.css"

/** 汇总本组工具调用的实时状态文案，供折叠工具组头部展示。 */
export const getToolGroupActivity = (tools: AgentToolCall[]) => {
  const running = tools.find((tool) => tool.state === "input-available")
  if (running) return `正在${running.title}`
  if (tools.some((tool) => tool.state === "output-error")) return "工具调用失败"
  if (tools.some((tool) => tool.state === "output-denied")) return "操作已取消"
  const completed = tools
    .filter((tool) => tool.state === "output-available")
    .map((tool) => tool.title)
  const pending = tools.find((tool) => tool.state === "approval-requested")
  return (
    [
      completed.length ? `已${completed.join("、")}` : "",
      pending ? `待确认${pending.title}` : "",
    ]
      .filter(Boolean)
      .join("，") || "等待执行"
  )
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
  const [open, setOpen] = useState(tool.state === "output-error")
  const isRunning = tool.state === "input-available"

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
          <ToolStatusMark state={tool.state} />
          <ExternalLinkIcon
            aria-hidden="true"
            className="size-3 shrink-0 opacity-60"
          />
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
        <ToolStatusMark state={tool.state} />
        <ChevronDownIcon
          aria-hidden="true"
          className={styles.chevron}
          data-open={open ? "true" : undefined}
        />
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
            <div className={styles.toolDetailPanel}>
              {tool.fileChange ? (
                <AgentFilePreview {...tool.fileChange} />
              ) : (tool.state === "output-available" ||
                  tool.state === "approval-requested") &&
                tool.output ? (
                <AgentToolResult output={tool.output} />
              ) : tool.state === "output-error" ? (
                <p role="alert" className="text-destructive">
                  工具调用失败，请稍后重试。
                </p>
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
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
