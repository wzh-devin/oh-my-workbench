import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"
import { BookmarkIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import type { AgentMessage } from "../../model/agent-state"
import styles from "../../styles/agent-turn-minimap.module.css"

type TurnItem = {
  id: string
  prompt: string
  replyPreview: string
}

const BOOKMARK_STORAGE_PREFIX = "workbench.agent.bookmarks."

/** 清理常见 Markdown 标记，生成干净的单段摘要文本用于悬浮预览卡展示。 */
function stripMarkdown(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " [代码片段] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>]+/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim()
}

function loadBookmarks(sessionId: string): string[] {
  try {
    const raw = localStorage.getItem(`${BOOKMARK_STORAGE_PREFIX}${sessionId}`)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === "string")
  } catch {
    return []
  }
}

function saveBookmarks(sessionId: string, ids: string[]) {
  try {
    localStorage.setItem(
      `${BOOKMARK_STORAGE_PREFIX}${sessionId}`,
      JSON.stringify(ids)
    )
  } catch {
    // 浏览器存储不可用时仅保留内存状态。
  }
}

/** 按距离计算鱼眼波浪刻度宽度（px），悬停处最长，向两侧平滑衰减。 */
function getTickWidth(
  index: number,
  hoveredIndex: number | null,
  isActive: boolean,
  isBookmarked: boolean
): number {
  if (hoveredIndex !== null) {
    const distance = Math.abs(index - hoveredIndex)
    if (distance === 0) return 26
    if (distance === 1) return 19
    if (distance === 2) return 14
    if (distance === 3) return 10
    if (distance === 4) return 8
    return 6
  }
  if (isActive) return 14
  if (isBookmarked) return 10
  return 6
}

/** 对话轮次导航；父级按 sessionId 设置 key，切换会话时重建书签与悬停状态。 */
export function AgentTurnMinimap({
  sessionId,
  messages,
  containerRef,
}: {
  sessionId: string
  messages: (AgentMessage & { status?: string })[]
  containerRef: RefObject<HTMLDivElement | null>
}) {
  const reduced = Boolean(useReducedMotion())
  const railRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [popoverTop, setPopoverTop] = useState(0)
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null)
  const [bookmarks, setBookmarks] = useState<string[]>(() =>
    loadBookmarks(sessionId)
  )

  // 按「用户提问 + 紧随的助手回复」归组为可导航轮次。
  const turns = useMemo<TurnItem[]>(() => {
    const result: TurnItem[] = []
    for (let index = 0; index < messages.length; index++) {
      const current = messages[index]
      if (current.role !== "user") continue
      const next = messages[index + 1]
      const replyRaw =
        next && next.role === "assistant" ? next.text : ""
      result.push({
        id: current.id,
        prompt: current.text.trim() || "（无文本提问）",
        replyPreview: replyRaw ? stripMarkdown(replyRaw) : "等待回复…",
      })
    }
    return result
  }, [messages])

  // 监听真实滚动容器的位置，顶部高亮首轮、底部高亮末轮，中间按阅读锚点平滑追踪当前轮次。
  useEffect(() => {
    const container = containerRef.current
    if (!container || turns.length < 2) return

    const findScrollContainer = (): HTMLElement => {
      const firstNode = container.querySelector<HTMLElement>("[data-turn-id]")
      let el: HTMLElement | null = firstNode?.parentElement ?? null
      while (el && el !== container) {
        const overflowY = window.getComputedStyle(el).overflowY
        if (overflowY === "auto" || overflowY === "scroll") {
          return el
        }
        el = el.parentElement
      }
      return container
    }

    let activeScroller: HTMLElement = findScrollContainer()
    let frame = 0

    const syncActiveTurn = (scroller: HTMLElement) => {
      frame = 0
      const nodes = Array.from(
        container.querySelectorAll<HTMLElement>("[data-turn-id]")
      )
      if (!nodes.length) return

      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      if (
        maxScroll <= 4 ||
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 24
      ) {
        setActiveTurnId(turns[turns.length - 1].id)
        return
      }
      if (scroller.scrollTop <= 8) {
        setActiveTurnId(turns[0].id)
        return
      }

      // 随滚动进度将读取锚点从视口顶部平滑过渡到底部，确保短消息也能从头到尾逐条高亮。
      const progress = Math.min(1, Math.max(0, scroller.scrollTop / maxScroll))
      const scrollerRect = scroller.getBoundingClientRect()
      const anchorY =
        scrollerRect.top + scrollerRect.height * (0.15 + progress * 0.7)

      let activeId = nodes[0].dataset.turnId ?? turns[0].id
      for (const node of nodes) {
        const rect = node.getBoundingClientRect()
        if (rect.top <= anchorY) {
          activeId = node.dataset.turnId ?? activeId
        } else {
          break
        }
      }
      setActiveTurnId(activeId)
    }

    const onScroll = (event: Event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target !== railRef.current &&
        !railRef.current?.contains(event.target)
      ) {
        activeScroller = event.target
      }
      if (frame) return
      frame = window.requestAnimationFrame(() => syncActiveTurn(activeScroller))
    }

    const onResize = () => {
      activeScroller = findScrollContainer()
      if (frame) return
      frame = window.requestAnimationFrame(() => syncActiveTurn(activeScroller))
    }

    syncActiveTurn(activeScroller)
    // 使用捕获阶段监听，确保能稳定捕获 Conversation 内部实际滚动层的 scroll 事件。
    container.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    })
    window.addEventListener("resize", onResize, { passive: true })
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      container.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", onResize)
    }
  }, [containerRef, turns])

  useEffect(
    () => () => {
      if (closeTimerRef.current !== null)
        window.clearTimeout(closeTimerRef.current)
    },
    []
  )

  if (turns.length < 2) return null

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const scheduleClose = () => {
    cancelClose()
    closeTimerRef.current = window.setTimeout(() => {
      setHoveredIndex(null)
    }, 140)
  }

  const handleHoverTick = (index: number, button: HTMLButtonElement) => {
    cancelClose()
    setHoveredIndex(index)
    const rail = railRef.current
    if (!rail) return
    const railRect = rail.getBoundingClientRect()
    const btnRect = button.getBoundingClientRect()
    const centerY = btnRect.top - railRect.top + btnRect.height / 2
    // 将预览卡垂直中心对齐当前刻度，并限制在刻度条高度范围内避免溢出。
    const estimatedHalfHeight = 58
    const clamped = Math.max(
      -20,
      Math.min(railRect.height - estimatedHalfHeight * 2 + 20, centerY - estimatedHalfHeight)
    )
    setPopoverTop(clamped)
  }

  const jumpToTurn = (turnId: string) => {
    const container = containerRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(
      `[data-turn-id="${CSS.escape(turnId)}"]`
    )
    if (!target) return
    target.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "start",
    })
    setActiveTurnId(turnId)
  }

  const toggleBookmark = (turnId: string) => {
    setBookmarks((current) => {
      const next = current.includes(turnId)
        ? current.filter((item) => item !== turnId)
        : [...current, turnId]
      saveBookmarks(sessionId, next)
      return next
    })
  }

  const hoveredTurn = hoveredIndex !== null ? turns[hoveredIndex] : null
  const bookmarkSet = new Set(bookmarks)

  return (
    <aside
      ref={railRef}
      aria-label="对话轮次快速导航"
      className={`${styles.rail} hidden lg:flex`}
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
    >
      <div className={styles.ticksScroll}>
        {turns.map((turn, index) => {
          const isHovered = hoveredIndex === index
          const isActive = activeTurnId === turn.id
          const isBookmarked = bookmarkSet.has(turn.id)
          const width = getTickWidth(index, hoveredIndex, isActive, isBookmarked)

          return (
            <button
              key={turn.id}
              type="button"
              className={styles.tickBtn}
              aria-label={`跳转到第 ${index + 1} 轮：${turn.prompt.slice(0, 40)}`}
              aria-current={isActive ? "location" : undefined}
              onMouseEnter={(event) => handleHoverTick(index, event.currentTarget)}
              onFocus={(event) => handleHoverTick(index, event.currentTarget)}
              onClick={() => jumpToTurn(turn.id)}
            >
              <span
                className={styles.tickBar}
                style={{ width }}
                data-active={isActive ? "true" : undefined}
                data-bookmarked={isBookmarked ? "true" : undefined}
                data-hovered={isHovered ? "true" : undefined}
              />
            </button>
          )
        })}
      </div>

      <AnimatePresence initial={false}>
        {hoveredTurn && (
          <motion.div
            key="turn-popover"
            role="region"
            aria-label="轮次内容预览"
            className={styles.popover}
            style={{ top: popoverTop }}
            initial={reduced ? { opacity: 0 } : { opacity: 0, x: 6, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    x: 4,
                    scale: 0.98,
                    transition: { duration: motionTokens.duration.exit },
                  }
            }
            transition={reduced ? { duration: 0 } : motionTokens.spring.snappy}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          >
            <div className={styles.popoverInner}>
              <div className={styles.popoverHeader}>
                <button
                  type="button"
                  className={styles.popoverJumpBtn}
                  onClick={() => jumpToTurn(hoveredTurn.id)}
                >
                  <span className={styles.popoverTitle}>
                    {hoveredTurn.prompt}
                  </span>
                  <span className={styles.popoverSummary}>
                    {hoveredTurn.replyPreview}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.bookmarkBtn}
                  data-bookmarked={
                    bookmarkSet.has(hoveredTurn.id) ? "true" : undefined
                  }
                  aria-label={
                    bookmarkSet.has(hoveredTurn.id) ? "取消收藏" : "收藏此轮对话"
                  }
                  aria-pressed={bookmarkSet.has(hoveredTurn.id)}
                  onClick={() => toggleBookmark(hoveredTurn.id)}
                >
                  <BookmarkIcon
                    aria-hidden="true"
                    className="size-4"
                    fill={
                      bookmarkSet.has(hoveredTurn.id) ? "currentColor" : "none"
                    }
                  />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </aside>
  )
}
