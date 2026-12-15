import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react"
import {
  AnimatePresence,
  animate,
  motion,
  useReducedMotion,
  type AnimationPlaybackControls,
  type Transition,
} from "motion/react"
import { ThumbsDownIcon, ThumbsUpIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import styles from "./feedback-actions.module.css"

export type FeedbackRating = "up" | "down"

export interface FeedbackActionsProps {
  rating?: FeedbackRating | null
  onRatingChange?: (rating: FeedbackRating | null) => void
  negativeReasons?: readonly string[]
  positiveReasons?: readonly string[]
  allowComment?: boolean
  commentPlaceholder?: string
  thanksDuration?: number
  leading?: ReactNode
  /** 紧跟在点赞/点踩之后、同属操作组的按钮；trailing 则是靠右对齐的元数据。 */
  afterRating?: ReactNode
  trailing?: ReactNode
  disabled?: boolean
  className?: string
}

const DEFAULT_NEGATIVE_REASONS = [
  "不够准确",
  "缺少细节",
  "格式不合适",
  "未解决问题",
  "其他",
] as const

const DEFAULT_POSITIVE_REASONS = [
  "准确清晰",
  "步骤合理",
  "节省时间",
  "格式舒服",
] as const

const SPRING = { ...motionTokens.spring.snappy } as const
const EASE = [...motionTokens.ease.standard] as [number, number, number, number]

const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(" ")

/** 监听面板内容高度变化并以弹簧平滑过渡，避免表单切换感谢态时页面跳动。 */
function useAutoHeight(reduced: boolean) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const box = outer.current
    const content = inner.current
    if (!box || !content || typeof ResizeObserver === "undefined") return
    let height = content.offsetHeight
    let width = content.offsetWidth
    let controls: AnimationPlaybackControls | undefined
    const release = () => {
      box.style.height = ""
      controls = undefined
    }
    const observer = new ResizeObserver(() => {
      const nextHeight = content.offsetHeight
      const nextWidth = content.offsetWidth
      const resized = nextWidth !== width
      width = nextWidth
      if (nextHeight === height) return
      const from = controls ? box.getBoundingClientRect().height : height
      height = nextHeight
      controls?.stop()
      if (reduced || resized) {
        release()
        return
      }
      controls = animate(
        box,
        { height: [from, nextHeight] },
        { ...SPRING, onComplete: release }
      )
    })
    observer.observe(content)
    return () => {
      observer.disconnect()
      controls?.stop()
    }
  }, [reduced])

  return { outer, inner }
}

/** 提交成功时单次绘制勾选路径，遵循 prefers-reduced-motion。 */
function DrawnCheck({ reduced }: { reduced: boolean }) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <motion.path
        d="M3.25 8.5 6.5 11.75 12.75 4.75"
        initial={reduced ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{
          duration: motionTokens.duration.standard,
          ease: EASE,
          delay: 0.05,
        }}
      />
    </svg>
  )
}

function ThumbButton({
  kind,
  active,
  expanded,
  controls,
  disabled,
  buttonRef,
  onPress,
}: {
  kind: FeedbackRating
  active: boolean
  expanded: boolean
  controls: string
  disabled: boolean
  buttonRef: RefObject<HTMLButtonElement | null>
  onPress: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  const Icon = kind === "up" ? ThumbsUpIcon : ThumbsDownIcon
  const label = kind === "up" ? "点赞" : "点踩"
  const tip =
    kind === "up"
      ? active
        ? "取消点赞"
        : "有帮助"
      : active
        ? "取消点踩"
        : "需要改进"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            ref={buttonRef}
            type="button"
            className={styles.iconButton}
            data-active={active || undefined}
            aria-pressed={active}
            aria-label={label}
            aria-expanded={expanded}
            aria-controls={expanded ? controls : undefined}
            disabled={disabled}
            onClick={onPress}
          />
        }
      >
        <span className={styles.thumb} aria-hidden="true">
          <Icon className="size-[15px]" strokeWidth={1.75} />
          <Icon
            className={cx("size-[15px]", styles.thumbFill)}
            strokeWidth={1.75}
            fill="currentColor"
          />
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tip}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Arc Pro FeedbackActions：
 * 光学左对齐消息操作栏；点赞/点踩原地淡入实心图标并展开弹簧高度反馈面板，提交后绘制对勾并自动收起。
 */
export function FeedbackActions({
  rating: ratingProp,
  onRatingChange,
  negativeReasons = DEFAULT_NEGATIVE_REASONS,
  positiveReasons = DEFAULT_POSITIVE_REASONS,
  allowComment = true,
  commentPlaceholder = "补充说明（可选）",
  thanksDuration = 1600,
  leading,
  afterRating,
  trailing,
  disabled = false,
  className,
}: FeedbackActionsProps) {
  const reduced = Boolean(useReducedMotion())
  const id = useId()
  const panelId = `${id}-panel`
  const headingId = `${id}-heading`
  const [ratingState, setRatingState] = useState<FeedbackRating | null>(null)
  const rating = ratingProp !== undefined ? ratingProp : ratingState
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<FeedbackRating>("down")
  const [phase, setPhase] = useState<"idle" | "thanks">("idle")
  const [reasons, setReasons] = useState<string[]>([])
  const [comment, setComment] = useState("")
  const [announcement, setAnnouncement] = useState("")

  const upRef = useRef<HTMLButtonElement>(null)
  const downRef = useRef<HTMLButtonElement>(null)
  const firstChipRef = useRef<HTMLButtonElement>(null)
  const commentRef = useRef<HTMLTextAreaElement>(null)
  const thanksRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const focusOnOpen = useRef(false)
  const focusThanks = useRef(false)
  const { outer, inner } = useAutoHeight(reduced)

  const offered = kind === "down" ? negativeReasons : positiveReasons

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  useEffect(() => {
    if (open && focusOnOpen.current) {
      focusOnOpen.current = false
      ;(firstChipRef.current ?? commentRef.current)?.focus({
        preventScroll: true,
      })
    }
  }, [open, kind])

  useEffect(() => {
    if (phase === "thanks" && focusThanks.current) {
      focusThanks.current = false
      thanksRef.current?.focus({ preventScroll: true })
    }
  }, [phase])

  const thumbRef = (which: FeedbackRating) => (which === "up" ? upRef : downRef)

  const commitRating = (next: FeedbackRating | null) => {
    setRatingState(next)
    onRatingChange?.(next)
  }

  const close = (returnFocus: boolean) => {
    window.clearTimeout(timerRef.current)
    setOpen(false)
    if (returnFocus) thumbRef(kind).current?.focus({ preventScroll: true })
  }

  const press = (
    which: FeedbackRating,
    event: MouseEvent<HTMLButtonElement>
  ) => {
    window.clearTimeout(timerRef.current)
    if (rating === which) {
      commitRating(null)
      setOpen(false)
      setAnnouncement("已取消评价")
      return
    }
    commitRating(which)
    const follow =
      which === "down"
        ? negativeReasons.length > 0 || allowComment
        : positiveReasons.length > 0
    setKind(which)
    setReasons([])
    setComment("")
    setPhase("idle")
    setOpen(follow)
    focusOnOpen.current = follow && which === "down" && event.detail === 0
    setAnnouncement(which === "up" ? "已点赞" : "已点踩")
  }

  const toggleReason = (reason: string) => {
    setReasons((current) =>
      current.includes(reason)
        ? current.filter((item) => item !== reason)
        : offered.filter((item) => item === reason || current.includes(item))
    )
  }

  const canSubmit = reasons.length > 0 || comment.trim().length > 0

  const submit = (viaKeyboard: boolean) => {
    if (!canSubmit) return
    window.clearTimeout(timerRef.current)
    focusThanks.current =
      viaKeyboard || Boolean(panelRef.current?.contains(document.activeElement))
    setPhase("thanks")
    setAnnouncement("感谢反馈")
    timerRef.current = window.setTimeout(() => {
      const focused = Boolean(
        panelRef.current?.contains(document.activeElement)
      )
      setOpen(false)
      if (focused) thumbRef(kind).current?.focus({ preventScroll: true })
    }, thanksDuration)
  }

  const onPanelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation()
      close(true)
    }
  }

  const chips = offered.length ? (
    <div
      className={styles.chips}
      role="group"
      aria-label={kind === "down" ? "改进原因" : "满意原因"}
    >
      {offered.map((reason, index) => (
        <button
          key={reason}
          ref={index === 0 ? firstChipRef : undefined}
          type="button"
          className={styles.chip}
          aria-pressed={reasons.includes(reason)}
          onClick={(event) => {
            const picking = !reasons.includes(reason)
            toggleReason(reason)
            if (picking && reason === "其他" && event.detail > 0) {
              commentRef.current?.focus({ preventScroll: true })
            }
          }}
        >
          {reason}
        </button>
      ))}
    </div>
  ) : null

  const negativePanel = (
    <div className={styles.form} role="group" aria-labelledby={headingId}>
      <div className={styles.head}>
        <span id={headingId} className={styles.heading}>
          哪里可以更好？
        </span>
        <button
          type="button"
          className={styles.close}
          aria-label="关闭反馈"
          onClick={(event) => close(event.detail === 0)}
        >
          <XIcon className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {chips}
      {allowComment && (
        <textarea
          ref={commentRef}
          className={styles.comment}
          value={comment}
          maxLength={600}
          rows={2}
          aria-label="补充反馈说明"
          placeholder={
            reasons.includes("其他") ? "请描述具体问题…" : commentPlaceholder
          }
          onChange={(event) => setComment(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              submit(true)
            }
          }}
        />
      )}
      <div className={styles.footer}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={(event) => close(event.detail === 0)}
        >
          取消
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!canSubmit}
          onClick={(event) => submit(event.detail === 0)}
        >
          提交
        </Button>
      </div>
    </div>
  )

  const positivePanel = (
    <div className={styles.form} role="group" aria-label="哪里做得好？">
      <div className={styles.head}>
        <span className={styles.heading}>哪里做得好？</span>
        <Button
          type="button"
          variant={reasons.length ? "default" : "ghost"}
          size="sm"
          className={styles.headAction}
          onClick={(event) =>
            reasons.length
              ? submit(event.detail === 0)
              : close(event.detail === 0)
          }
        >
          {reasons.length ? "发送" : "跳过"}
        </Button>
      </div>
      {chips}
    </div>
  )

  const thanksPanel = (
    <div ref={thanksRef} className={styles.thanks} tabIndex={-1}>
      <span className={styles.thanksIcon}>
        <DrawnCheck reduced={reduced} />
      </span>
      <span className={styles.thanksTitle}>感谢反馈</span>
    </div>
  )

  const contentKey = phase === "thanks" ? "thanks" : kind

  return (
    <div
      className={cx(styles.feedback, className)}
      data-rating={rating ?? undefined}
    >
      <div className={styles.row}>
        <div className={styles.actions} role="group" aria-label="回复操作">
          {leading}
          <ThumbButton
            kind="up"
            active={rating === "up"}
            expanded={open && kind === "up"}
            controls={panelId}
            disabled={disabled}
            buttonRef={upRef}
            onPress={(event) => press("up", event)}
          />
          <ThumbButton
            kind="down"
            active={rating === "down"}
            expanded={open && kind === "down"}
            controls={panelId}
            disabled={disabled}
            buttonRef={downRef}
            onPress={(event) => press("down", event)}
          />
          {afterRating}
        </div>
        {trailing ? <div className={styles.trailing}>{trailing}</div> : null}
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="panel"
            id={panelId}
            ref={panelRef}
            className={styles.panelClip}
            onKeyDown={onPanelKey}
            initial={{ height: reduced ? "auto" : 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: reduced ? "auto" : 0, opacity: 0 }}
            transition={
              reduced
                ? ({ duration: motionTokens.duration.instant } as Transition)
                : {
                    height: SPRING,
                    opacity: {
                      duration: motionTokens.duration.fast,
                      ease: EASE,
                    },
                  }
            }
          >
            <div className={styles.panelPad}>
              <div ref={outer} className={styles.panel}>
                <div ref={inner} className={styles.panelInner}>
                  <AnimatePresence initial={false} mode="popLayout">
                    <motion.div
                      key={contentKey}
                      className={styles.panelContent}
                      initial={{ opacity: 0, y: reduced ? 0 : 2 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{
                        opacity: 0,
                        transition: { duration: motionTokens.duration.instant },
                      }}
                      transition={{
                        duration: motionTokens.duration.fast,
                        ease: EASE,
                        delay: 0.04,
                      }}
                    >
                      {phase === "thanks"
                        ? thanksPanel
                        : kind === "down"
                          ? negativePanel
                          : positivePanel}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <span className={styles.srOnly} role="status" aria-live="polite">
        {announcement}
      </span>
    </div>
  )
}

export { styles as feedbackActionStyles }
