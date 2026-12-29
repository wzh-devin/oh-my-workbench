import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
/** Open the workbench verification window only after an explicit user gesture. */
export function UnlockDialog({
  title = "解锁受保护内容",
  onUnlock,
  onCancel,
  onClose,
}: {
  title?: string
  onUnlock: () => Promise<void>
  onCancel: () => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  /** Keep the draft in this window while the platform verifies the current account. */
  async function verify() {
    setBusy(true)
    setError("")
    try {
      await onUnlock()
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "验证失败，请重试")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          请在工作台窗口验证身份。验证通过后，本次会话可访问加锁内容 5 分钟。
        </p>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            取消
          </Button>
          <Button type="button" onClick={() => void verify()} disabled={busy}>
            {busy && <Spinner />}
            {busy ? "等待工作台验证" : error ? "重试" : "前往工作台验证"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
