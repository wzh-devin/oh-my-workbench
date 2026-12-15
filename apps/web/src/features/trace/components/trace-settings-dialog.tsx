import { useEffect, useState, type FormEvent } from "react"
import { AlertCircleIcon, BellIcon } from "lucide-react"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { traceApi } from "../api/trace-api"
import type { TraceSettings } from "../types/trace"

interface TraceSettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

/** 解析阈值输入：空白为 0（不告警），负数与非数字无效。 */
function parseThreshold(value: string): number | null {
  if (!value.trim()) return 0
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

/** 成本告警阈值设置：单次执行与每日成本超过阈值时分别记为告警。 */
export function TraceSettingsDialog({
  open,
  onOpenChange,
  onSaved,
}: TraceSettingsDialogProps) {
  const [settings, setSettings] = useState<TraceSettings | null>(null)
  const [runValue, setRunValue] = useState("")
  const [dailyValue, setDailyValue] = useState("")
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    traceApi
      .getSettings(controller.signal)
      .then((data) => {
        setSettings(data)
        setRunValue(data.runCostWarning ? String(data.runCostWarning) : "")
        setDailyValue(
          data.dailyCostWarning ? String(data.dailyCostWarning) : ""
        )
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setLoadError(
          error instanceof Error ? error.message : "读取告警设置失败"
        )
      })
    return () => controller.abort()
  }, [open, reloadKey])

  const runCost = parseThreshold(runValue)
  const dailyCost = parseThreshold(dailyValue)

  /** 保存阈值；版本冲突时提示重新打开。 */
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!settings || runCost === null || dailyCost === null) return
    setPending(true)
    setSaveError(null)
    try {
      setSettings(
        await traceApi.saveSettings({
          runCostWarning: runCost,
          dailyCostWarning: dailyCost,
          version: settings.version,
        })
      )
      onSaved()
      onOpenChange(false)
    } catch (error: unknown) {
      setSaveError(error instanceof Error ? error.message : "保存告警设置失败")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next)
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={!pending}
        className="sm:max-w-sm"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 pr-6">
            <BellIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <DialogTitle>成本告警</DialogTitle>
          </div>
        </DialogHeader>
        {loadError ? (
          <Alert variant="destructive">
            <AlertCircleIcon aria-hidden="true" />
            <AlertDescription>{loadError}</AlertDescription>
            <AlertAction>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  setLoadError(null)
                  setReloadKey((key) => key + 1)
                }}
              >
                重试
              </Button>
            </AlertAction>
          </Alert>
        ) : !settings ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field data-invalid={runCost === null || undefined}>
              <FieldLabel htmlFor="trace-run-cost">单次执行（USD）</FieldLabel>
              <Input
                id="trace-run-cost"
                inputMode="decimal"
                placeholder="不告警"
                value={runValue}
                disabled={pending}
                aria-invalid={runCost === null || undefined}
                onChange={(event) => setRunValue(event.target.value)}
              />
              <FieldDescription>
                超过后该次执行的根节点记为告警。
              </FieldDescription>
            </Field>
            <Field data-invalid={dailyCost === null || undefined}>
              <FieldLabel htmlFor="trace-daily-cost">
                每日合计（USD）
              </FieldLabel>
              <Input
                id="trace-daily-cost"
                inputMode="decimal"
                placeholder="不告警"
                value={dailyValue}
                disabled={pending}
                aria-invalid={dailyCost === null || undefined}
                onChange={(event) => setDailyValue(event.target.value)}
              />
              <FieldDescription>超过后在轨迹看板顶部提示。</FieldDescription>
            </Field>
            {saveError && (
              <Alert variant="destructive">
                <AlertCircleIcon aria-hidden="true" />
                <AlertDescription>{saveError}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={pending || runCost === null || dailyCost === null}
              >
                {pending && <Spinner className="size-3.5" />}
                {pending ? "保存中…" : "保存"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
