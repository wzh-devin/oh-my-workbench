import { useId, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

/** 变更登录或解锁凭据前确认当前密码，移除凭据时使用破坏性确认。 */
export function CredentialDialog({
  removing,
  title,
  action,
  onConfirm,
  onClose,
}: {
  removing: boolean
  title: string
  action: string
  onConfirm: (password: string) => Promise<void>
  onClose: () => void
}) {
  const id = useId()
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  // 同一密码表单复用布局；撤销凭据使用项目的破坏性确认组件。
  const Root = removing ? AlertDialog : Dialog
  const Content = removing ? AlertDialogContent : DialogContent
  const Header = removing ? AlertDialogHeader : DialogHeader
  const Title = removing ? AlertDialogTitle : DialogTitle
  const Footer = removing ? AlertDialogFooter : DialogFooter
  /** 提交期间禁止关闭，失败后保留重试入口。 */
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await onConfirm(password)
    } catch (failure) {
      setError(
        failure instanceof DOMException && failure.name === "NotAllowedError"
          ? "设置已取消，可以重试"
          : failure instanceof Error
            ? failure.message
            : "操作失败，请重试"
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <Content
        aria-describedby={undefined}
        {...(!removing ? { showCloseButton: !busy } : {})}
      >
        <Header>
          <Title>{title}</Title>
        </Header>
        <form
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
          aria-busy={busy}
        >
          <Field>
            <FieldLabel htmlFor={id}>登录密码</FieldLabel>
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              autoFocus
              maxLength={24}
              placeholder="输入当前登录密码"
              value={password}
              disabled={busy}
              aria-invalid={!!error}
              aria-describedby={error ? `${id}-error` : undefined}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          {error && (
            <p
              id={`${id}-error`}
              role="alert"
              className="text-sm text-destructive"
            >
              {error}
            </p>
          )}
          <Footer>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button
              type="submit"
              variant={removing ? "destructive" : "default"}
              disabled={busy || !password}
            >
              {busy ? "正在验证" : action}
            </Button>
          </Footer>
        </form>
      </Content>
    </Root>
  )
}
