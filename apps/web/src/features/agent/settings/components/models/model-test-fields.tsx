import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import type { useSettingsAction } from "../../model/settings-state"

const checks = [
  { name: "generation", label: "文本生成" },
  { name: "streaming", label: "流式输出" },
  { name: "tools", label: "工具调用" },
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
    toggleModelCheck: (check: "streaming" | "tools", checked: boolean) => void
    testCurrent: () => Promise<unknown>
    cancelModelTest: () => void
  }
}

/** 选项与其验证结果共用一行；只呈现状态，请求与保存门槛仍由 Hook 管理。 */
export function ModelTestFields({ id, state }: Props) {
  const reducedMotion = useReducedMotion()
  const transition = reducedMotion
    ? { duration: 0.1 }
    : { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const }
  const pending = state.formAction.pending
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
            {pending && <Spinner aria-hidden="true" />}
            {pending
              ? "取消测试"
              : state.testResults.length || state.modelTestError
                ? "重新测试"
                : "测试模型"}
          </Button>
        </div>
        <div className="flex flex-col gap-2">
          {checks.map(({ name, label }) => {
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
            return (
              <div key={name} className="flex flex-col gap-1">
                <Field orientation="horizontal" aria-label={label}>
                  <Checkbox
                    id={`${id}-${name}`}
                    checked={selected}
                    disabled={
                      name === "generation" ||
                      pending ||
                      state.saveAction.pending
                    }
                    aria-describedby={`${id}-${name}-status`}
                    onCheckedChange={(checked) => {
                      if (name !== "generation")
                        state.toggleModelCheck(name, checked === true)
                    }}
                  />
                  <FieldLabel htmlFor={`${id}-${name}`} className="font-normal">
                    {label}
                  </FieldLabel>
                  <span
                    id={`${id}-${name}-status`}
                    aria-live="polite"
                    aria-atomic="true"
                    className="flex min-h-6 items-center justify-end"
                  >
                    <AnimatePresence initial={false} mode="wait">
                      <motion.span
                        key={status}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={transition}
                        className="inline-flex items-center"
                      >
                        <span className="sr-only">{label}：</span>
                        {status === "passed" || status === "failed" ? (
                          <Badge
                            title={message}
                            aria-label={
                              message ? `${label}失败：${message}` : undefined
                            }
                            variant={
                              status === "passed"
                                ? "success-light"
                                : "destructive-light"
                            }
                          >
                            {status === "passed" ? "通过" : "失败"}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {status === "off"
                              ? "—"
                              : status === "pending"
                                ? "等待结果"
                                : "未测试"}
                          </span>
                        )}
                      </motion.span>
                    </AnimatePresence>
                  </span>
                </Field>
              </div>
            )
          })}
        </div>
      </section>
    </>
  )
}
