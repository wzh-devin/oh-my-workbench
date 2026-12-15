import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react"
import {
  AlertCircleIcon,
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import {
  ansiToLines,
  type CodeBlockToken,
} from "@/components/reui/code-block/code-block"
import { ScrollArea } from "@/components/ui/scroll-area"
import type { ToolPart } from "@/components/ai-elements/tool"
import { JOB_STATUS } from "@workbench/agent-tools/enums"
import { JOB_STATUS_LABEL, type JobStatus } from "../../model/agent-state"
import { toast } from "sonner"
import styles from "../../styles/agent-chat.module.css"

const COMMAND_COLLAPSE_THRESHOLD = 100
/** 命令区折叠态固定 2 行高度（font-size 12px / line-height 18px），避免与展开态切换产生跳变。 */
const COLLAPSED_COMMAND_HEIGHT = 36

type AnsiTokenStyle = CSSProperties &
  Partial<Record<"--cb-c" | "--cb-cd", string>>

function buildAnsiTokenStyle(token: CodeBlockToken): CSSProperties | undefined {
  if (!token.color && !token.colorDark && !token.fontStyle) return undefined
  const style: AnsiTokenStyle = {}
  if (token.color) style["--cb-c"] = token.color
  if (token.colorDark) style["--cb-cd"] = token.colorDark
  if (token.fontStyle === "italic") style.fontStyle = "italic"
  if (token.fontStyle === "bold") style.fontWeight = 700
  if (token.fontStyle === "underline") style.textDecoration = "underline"
  return style
}

/** 轻量复制按钮：复制成功后短暂切换为勾选图标，卸载时清理定时器。 */
function ShellCopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1500)
    } catch {
      toast.error("复制失败，请检查剪贴板权限")
    }
  }, [text])

  return (
    <button
      type="button"
      className={styles.shellCopyBtn}
      aria-label={copied ? "已复制" : label}
      title={copied ? "已复制" : label}
      onClick={handleCopy}
    >
      {copied ? (
        <CheckIcon className="size-3.5" aria-hidden="true" />
      ) : (
        <CopyIcon className="size-3.5" aria-hidden="true" />
      )}
    </button>
  )
}

/** Shows the job receipt when the launch tool returned before command completion. */
function ShellStatusFooter({
  state,
  jobStatus,
}: {
  state: ToolPart["state"]
  jobStatus?: JobStatus
}) {
  if (jobStatus && jobStatus !== JOB_STATUS.COMPLETED) {
    return (
      <span className={styles.shellStatus}>{JOB_STATUS_LABEL[jobStatus]}</span>
    )
  }
  if (state === "output-available") {
    return (
      <span className={styles.shellStatus}>
        <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>成功</span>
      </span>
    )
  }
  if (state === "input-available") {
    return (
      <span role="status" className={styles.shellStatus}>
        <span className={styles.liveRing} aria-hidden="true" />
        <span>运行中</span>
      </span>
    )
  }
  if (state === "output-error") {
    return (
      <span
        role="alert"
        className={`${styles.shellStatus} ${styles.toolStatusError}`}
      >
        <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>失败</span>
      </span>
    )
  }
  if (state === "output-denied") {
    return (
      <span className={styles.shellStatus}>
        <BanIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>已取消</span>
      </span>
    )
  }
  if (state === "approval-requested") {
    return (
      <span className={`${styles.shellStatus} ${styles.toolStatusWarn}`}>
        待确认
      </span>
    )
  }
  return null
}

/** 终端风格的命令执行卡片：上方展示可缩略展开与复制的 `$ 命令`，下方复用 ReUI `ansiToLines` 渲染可滚动复制的输出结果。 */
export function AgentShellOutput({
  command,
  output,
  jobStatus,
  state,
}: {
  command?: string
  output?: string
  jobStatus?: JobStatus
  state: ToolPart["state"]
}) {
  const reduced = Boolean(useReducedMotion())
  const isRunning = state === "input-available"
  const trimmedCommand = command?.trim() ?? ""
  const isLongCommand =
    trimmedCommand.length > COMMAND_COLLAPSE_THRESHOLD ||
    trimmedCommand.includes("\n")

  const [commandExpanded, setCommandExpanded] = useState(false)
  const [commandClamped, setCommandClamped] = useState(true)
  const scrollRootRef = useRef<HTMLDivElement>(null)

  const ansiLines = useMemo(() => (output ? ansiToLines(output) : []), [output])

  // 运行中流式追加输出时自动滚动到底部。
  useEffect(() => {
    if (!isRunning) return
    const viewport = scrollRootRef.current?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]'
    )
    if (viewport) {
      viewport.scrollTop = viewport.scrollHeight
    }
  }, [output, isRunning])

  const toggleCommandExpanded = useCallback(() => {
    if (!isLongCommand) return
    setCommandExpanded((prev) => {
      const next = !prev
      if (next) {
        setCommandClamped(false)
      } else if (reduced) {
        setCommandClamped(true)
      }
      return next
    })
  }, [isLongCommand, reduced])

  const handleToggleCommand = useCallback(() => {
    if (!isLongCommand) return
    // 用户正在拖选命令文本时不触发折叠切换。
    if (window.getSelection()?.toString()) return
    toggleCommandExpanded()
  }, [isLongCommand, toggleCommandExpanded])

  return (
    <div className={styles.shellCard}>
      <div className={styles.shellHeader}>
        <span className={styles.shellLabel}>Shell</span>
      </div>

      {trimmedCommand && (
        <div className={styles.shellCommandRow}>
          <div
            className={styles.shellCommandContent}
            data-expandable={isLongCommand ? "true" : undefined}
            onClick={isLongCommand ? handleToggleCommand : undefined}
          >
            {isLongCommand ? (
              <motion.div
                initial={false}
                animate={{
                  height: commandExpanded ? "auto" : COLLAPSED_COMMAND_HEIGHT,
                }}
                transition={
                  reduced ? { duration: 0 } : motionTokens.spring.smooth
                }
                onAnimationComplete={() => {
                  if (!commandExpanded) {
                    setCommandClamped(true)
                  }
                }}
                style={{ overflow: "hidden" }}
              >
                <code
                  className={
                    !commandExpanded && commandClamped
                      ? styles.shellCommandCodeCollapsed
                      : styles.shellCommandCode
                  }
                >
                  <span className={styles.shellPrompt} aria-hidden="true">
                    ${" "}
                  </span>
                  {trimmedCommand}
                </code>
              </motion.div>
            ) : (
              <code className={styles.shellCommandCode}>
                <span className={styles.shellPrompt} aria-hidden="true">
                  ${" "}
                </span>
                {trimmedCommand}
              </code>
            )}
          </div>

          <div className={styles.shellRowActions}>
            {isLongCommand && (
              <button
                type="button"
                className={styles.shellCopyBtn}
                aria-expanded={commandExpanded}
                aria-label={commandExpanded ? "收起命令" : "展开完整命令"}
                title={commandExpanded ? "收起命令" : "展开完整命令"}
                onClick={toggleCommandExpanded}
              >
                <ChevronDownIcon
                  aria-hidden="true"
                  className={styles.chevron}
                  data-open={commandExpanded ? "true" : undefined}
                />
              </button>
            )}
            <ShellCopyButton text={trimmedCommand} label="复制命令" />
          </div>
        </div>
      )}

      {(output || isRunning || state === "output-error") && (
        <div className={styles.shellOutputRow}>
          {output ? (
            <ScrollArea
              ref={scrollRootRef}
              className="scroll-fade-y min-w-0 flex-1 [&>[data-slot=scroll-area-viewport]]:max-h-56"
            >
              <pre className={styles.shellOutputPre}>
                {ansiLines.map((line) => (
                  <span key={line.number} className="block min-h-[1.25rem]">
                    {line.tokens.length === 0
                      ? line.text
                      : line.tokens.map((token, idx) => (
                          <span
                            key={idx}
                            style={buildAnsiTokenStyle(token)}
                            className={
                              token.color || token.colorDark
                                ? "text-[var(--cb-c)] dark:text-[var(--cb-cd,var(--cb-c))]"
                                : undefined
                            }
                          >
                            {token.content}
                          </span>
                        ))}
                  </span>
                ))}
              </pre>
            </ScrollArea>
          ) : isRunning ? (
            <div role="status" className={styles.shellEmptyOutput}>
              正在执行命令…
            </div>
          ) : (
            <div
              role="alert"
              className={`${styles.shellEmptyOutput} text-destructive`}
            >
              命令执行失败，未返回输出内容。
            </div>
          )}

          {output && (
            <div className={styles.shellRowActions}>
              <ShellCopyButton text={output} label="复制执行结果" />
            </div>
          )}
        </div>
      )}

      <div className={styles.shellFooter}>
        <ShellStatusFooter state={state} jobStatus={jobStatus} />
      </div>
    </div>
  )
}
