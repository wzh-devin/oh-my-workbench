import { useState } from "react"
import { AlertCircleIcon, ThumbsDownIcon, ThumbsUpIcon } from "lucide-react"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Textarea } from "@/components/ui/textarea"
import { traceApi } from "../api/trace-api"
import {
  TRACE_SCORE_NAME,
  type TraceScore,
  type TraceScoreName,
} from "../types/trace"

interface TraceScorePanelProps {
  runId: string
  /** 本次 Run 整体的评分（spanId 为空）。 */
  scores: readonly TraceScore[]
  onSaved: (score: TraceScore) => void
  onDeleted: (id: string) => void
}

const QUALITY_VALUES = [1, 2, 3, 4, 5] as const
/** 质量分含义，下标对应分值 - 1。 */
const QUALITY_LABELS = ["很差", "较差", "一般", "较好", "很好"] as const

/** Run 根节点的执行评价：有帮助/没帮助、1–5 质量分与备注（对齐 Langfuse Scores），再次点击已选项即撤销。 */
export function TraceScorePanel({
  runId,
  scores,
  onSaved,
  onDeleted,
}: TraceScorePanelProps) {
  const feedback = scores.find(
    (score) => score.name === TRACE_SCORE_NAME.USER_FEEDBACK
  )
  const quality = scores.find(
    (score) => score.name === TRACE_SCORE_NAME.QUALITY
  )
  const [comment, setComment] = useState(feedback?.comment ?? "")
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<{
    message: string
    retry: () => void
  } | null>(null)

  /** 执行一次评分写入；失败时保留可重试的同一操作。 */
  const run = (action: () => Promise<void>) => {
    setPending(true)
    setFailed(null)
    action()
      .catch((error: unknown) => {
        setFailed({
          message: error instanceof Error ? error.message : "评价保存失败",
          retry: () => run(action),
        })
      })
      .finally(() => setPending(false))
  }

  /** 选择或撤销某个评分值；撤销即删除该条评分。 */
  const toggle = (
    name: TraceScoreName,
    current: TraceScore | undefined,
    value: number,
    nextComment = current?.comment ?? ""
  ) =>
    run(async () => {
      if (current && current.value === value) {
        await traceApi.deleteScore(current.id)
        onDeleted(current.id)
        return
      }
      onSaved(
        await traceApi.saveScore({ runId, name, value, comment: nextComment })
      )
    })

  const commentChanged = comment.trim() !== (feedback?.comment ?? "")

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby="trace-score-title"
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h3 id="trace-score-title" className="text-sm font-medium">
            执行评价
          </h3>
          {pending ? (
            <Spinner aria-label="正在保存" />
          ) : feedback || quality ? (
            <Badge variant="success-light">已评价</Badge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          用于总览统计，也可在执行列表筛选出“没帮助”的执行排查。
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <span
          id="trace-score-feedback"
          className="text-xs text-muted-foreground"
        >
          是否有帮助
        </span>
        {/* Clicking the selected option clears it, which deletes that score. */}
        <ToggleGroup
          aria-labelledby="trace-score-feedback"
          variant="outline"
          size="sm"
          value={feedback ? [String(feedback.value)] : []}
          disabled={pending}
          onValueChange={(values) =>
            toggle(
              TRACE_SCORE_NAME.USER_FEEDBACK,
              feedback,
              values[0] === undefined
                ? (feedback?.value ?? 1)
                : Number(values[0]),
              comment.trim()
            )
          }
        >
          <ToggleGroupItem value="1">
            <ThumbsUpIcon aria-hidden="true" />
            有帮助
          </ToggleGroupItem>
          <ToggleGroupItem value="0">
            <ThumbsDownIcon aria-hidden="true" />
            没帮助
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span
            id="trace-score-quality"
            className="text-xs text-muted-foreground"
          >
            质量
          </span>
          {quality && (
            <span className="text-xs text-foreground">
              {QUALITY_LABELS[quality.value - 1]}
            </span>
          )}
        </div>
        <ToggleGroup
          aria-labelledby="trace-score-quality"
          variant="outline"
          size="sm"
          spacing={0}
          className="w-full"
          value={quality ? [String(quality.value)] : []}
          disabled={pending}
          onValueChange={(values) =>
            toggle(
              TRACE_SCORE_NAME.QUALITY,
              quality,
              values[0] === undefined
                ? (quality?.value ?? 1)
                : Number(values[0])
            )
          }
        >
          {QUALITY_VALUES.map((value) => (
            <ToggleGroupItem
              key={value}
              value={String(value)}
              aria-label={`${value} 分，${QUALITY_LABELS[value - 1]}`}
              className="flex-1 tabular-nums"
            >
              {value}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="flex flex-col gap-2">
        <Textarea
          value={comment}
          maxLength={2000}
          placeholder={
            feedback
              ? "补充说明（可选），例如哪里做得好或出了什么问题"
              : "选择有帮助或没帮助后可补充说明"
          }
          aria-label="评价备注"
          disabled={!feedback || pending}
          onChange={(event) => setComment(event.target.value)}
        />
        {feedback && commentChanged && (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => setComment(feedback.comment ?? "")}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  onSaved(
                    await traceApi.saveScore({
                      runId,
                      name: TRACE_SCORE_NAME.USER_FEEDBACK,
                      value: feedback.value,
                      comment: comment.trim(),
                    })
                  )
                })
              }
            >
              保存备注
            </Button>
          </div>
        )}
      </div>
      {failed && (
        <Alert variant="destructive">
          <AlertCircleIcon aria-hidden="true" />
          <AlertDescription>{failed.message}</AlertDescription>
          <AlertAction>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={failed.retry}
            >
              重试
            </Button>
          </AlertAction>
        </Alert>
      )}
    </section>
  )
}
