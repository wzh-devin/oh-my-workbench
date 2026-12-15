import {
  AlertCircleIcon,
  CheckIcon,
  ImageIcon,
  MessageSquareTextIcon,
  PlayIcon,
  RotateCwIcon,
  WavesIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { cn } from "cn"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import type { useSettingsAction } from "../../model/settings-state"

const checks = [
  { name: "generation", label: "文本生成", icon: MessageSquareTextIcon },
  { name: "streaming", label: "流式输出", icon: WavesIcon },
  { name: "tools", label: "工具调用", icon: WrenchIcon },
  { name: "vision", label: "图片识别", icon: ImageIcon },
] as const

type Props = {
  id: string
  state: {
    modelChecks: string[]
    modelReady: boolean
    testResults: { name: string; status: string; message?: string }[]
    modelTestError: string
    formAction: Pick<ReturnType<typeof useSettingsAction>, "pending">
    saveAction: Pick<ReturnType<typeof useSettingsAction>, "pending">
    toggleModelCheck: (
      check: "streaming" | "tools" | "vision",
      checked: boolean
    ) => void
    testCurrent: () => Promise<unknown>
    cancelModelTest: () => void
  }
}

/** 将三项能力呈现为可交互状态卡片；切换与检测反馈实时响应，请求门禁仍由 Hook 管理。 */
export function ModelTestFields({ id, state }: Props) {
  const reducedMotion = useReducedMotion()
  const transition = reducedMotion
    ? { duration: 0.1 }
    : { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const }
  const pending = state.formAction.pending
  const hasTested = Boolean(state.testResults.length || state.modelTestError)

  const failureMessages = [
    ...(state.modelTestError ? [state.modelTestError] : []),
    ...checks
      .map(({ name, label }) => {
        const result = state.testResults.find(
          (entry) => entry.name === name && entry.status === "failed"
        )
        return result?.message ? `${label}：${result.message}` : undefined
      })
      .filter((message): message is string => Boolean(message)),
  ]

  return (
    <>
      <Separator />
      <section
        aria-labelledby={`${id}-tests-title`}
        aria-busy={pending}
        className="flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 id={`${id}-tests-title`} className="text-sm font-medium">
            能力测试
          </h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!state.modelReady || state.saveAction.pending}
            onClick={() =>
              pending ? state.cancelModelTest() : void state.testCurrent()
            }
          >
            {pending ? (
              <Spinner aria-hidden="true" />
            ) : hasTested ? (
              <RotateCwIcon aria-hidden="true" />
            ) : (
              <PlayIcon aria-hidden="true" />
            )}
            {pending ? "取消测试" : hasTested ? "重新测试" : "测试模型"}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {checks.map(({ name, label, icon: Icon }) => {
            const selected = state.modelChecks.includes(name)
            const result = selected
              ? state.testResults.find((entry) => entry.name === name)
              : undefined
            const status = !selected
              ? "off"
              : pending
                ? "pending"
                : (result?.status ?? "idle")
            const message = status === "failed" ? result?.message : undefined
            const locked = name === "generation"
            const disabled = locked || pending || state.saveAction.pending

            return (
              <FieldLabel
                key={name}
                htmlFor={`${id}-${name}`}
                className={cn(
                  "transition-colors",
                  !disabled && "cursor-pointer",
                  status === "passed" &&
                    "has-data-checked:border-success/30 has-data-checked:bg-success/4 dark:has-data-checked:border-success/35 dark:has-data-checked:bg-success/10",
                  status === "failed" &&
                    "has-data-checked:border-destructive/30 has-data-checked:bg-destructive/4 dark:has-data-checked:border-destructive/35 dark:has-data-checked:bg-destructive/10"
                )}
              >
                <Field
                  aria-label={label}
                  className="flex flex-col justify-between gap-2.5"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <Icon
                      aria-hidden="true"
                      className={cn(
                        "size-4 transition-colors",
                        selected ? "text-foreground" : "text-muted-foreground"
                      )}
                    />
                    <Checkbox
                      id={`${id}-${name}`}
                      checked={selected}
                      disabled={disabled}
                      aria-describedby={`${id}-${name}-status`}
                      onCheckedChange={(checked) => {
                        if (!locked)
                          state.toggleModelCheck(name, checked === true)
                      }}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <span
                      className={cn(
                        "text-sm font-medium transition-colors",
                        !selected && "text-muted-foreground"
                      )}
                    >
                      {label}
                    </span>
                    <span
                      id={`${id}-${name}-status`}
                      aria-live="polite"
                      aria-atomic="true"
                      className="flex min-h-5 items-center"
                    >
                      <AnimatePresence initial={false} mode="wait">
                        <motion.span
                          key={status}
                          initial={{ opacity: 0, y: 2 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{
                            opacity: 0,
                            y: -2,
                            transition: { duration: 0.1 },
                          }}
                          transition={transition}
                          className="inline-flex items-center"
                        >
                          <span className="sr-only">{label}：</span>
                          {status === "passed" ? (
                            <Badge variant="success-light">
                              <CheckIcon aria-hidden="true" />
                              通过
                            </Badge>
                          ) : status === "failed" ? (
                            <Badge
                              title={message}
                              aria-label={
                                message ? `${label}失败：${message}` : undefined
                              }
                              variant="destructive-light"
                            >
                              <XIcon aria-hidden="true" />
                              失败
                            </Badge>
                          ) : status === "pending" ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-primary">
                              <Spinner aria-hidden="true" className="size-3" />
                              检测中
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {status === "off"
                                ? "点击启用"
                                : locked
                                  ? "必测 · 待测"
                                  : "待测试"}
                            </span>
                          )}
                        </motion.span>
                      </AnimatePresence>
                    </span>
                  </div>
                </Field>
              </FieldLabel>
            )
          })}
        </div>

        <AnimatePresence initial={false}>
          {failureMessages.length > 0 && !pending && (
            <motion.div
              key="test-failure-detail"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={transition}
            >
              <Alert variant="destructive">
                <AlertCircleIcon aria-hidden="true" />
                <AlertDescription>
                  {failureMessages.join("；")}
                </AlertDescription>
              </Alert>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </>
  )
}
