import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
/** false表示调用方已反馈失败；异常兜底通知，删除成功后才关闭。 */
export function DeleteConfirm({
  open,
  onOpenChange,
  title,
  description,
  onConfirm,
  error,
  onReload,
  reloading = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  onConfirm: () => boolean | Promise<boolean>
  error?: string
  onReload?: () => void
  reloading?: boolean
}) {
  const [pending, setPending] = useState(false)
  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!pending && !reloading) onOpenChange(value)
      }}
    >
      <AlertDialogContent aria-busy={pending || reloading}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {error && onReload && (
            <Button
              type="button"
              variant="outline"
              disabled={pending || reloading}
              onClick={onReload}
            >
              重新加载
            </Button>
          )}
          <AlertDialogCancel disabled={pending || reloading}>
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={pending || reloading}
            onClick={async (event) => {
              event.preventDefault()
              if (pending) return
              setPending(true)
              try {
                if (await onConfirm()) {
                  toast.success("已删除")
                  onOpenChange(false)
                }
              } catch {
                toast.error("删除失败，请重试。")
              } finally {
                setPending(false)
              }
            }}
          >
            确认删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
