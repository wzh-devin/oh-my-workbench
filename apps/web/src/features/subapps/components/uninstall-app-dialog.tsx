import { useState } from "react"
import { toast } from "sonner"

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
import { subAppsApi } from "../api/subapps-api"
import { useMarket } from "../model/market"
import type { SubAppDetail } from "../model/types"

export type UninstallTarget = Pick<SubAppDetail, "id" | "name" | "project">

/** 市场和服务详情共用确认流程，始终卸载打开对话框时选定的安装。 */
export function UninstallAppDialog({
  app,
  onClose,
  onSettled,
}: {
  app: UninstallTarget | null
  onClose: () => void
  onSettled: (removed: boolean) => void | Promise<void>
}) {
  const { refreshMarket } = useMarket()
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** 卸载失败时服务可能已停用，同步刷新市场与当前页面。 */
  async function remove(target: UninstallTarget) {
    setRemoving(true)
    setError(null)
    let removed = false
    try {
      await subAppsApi.remove(target.id)
      removed = true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "卸载失败，请重试")
    }
    await Promise.all([refreshMarket(), onSettled(removed)])
    setRemoving(false)
    if (removed) {
      onClose()
      toast.success(`已卸载「${target.name}」`)
    }
  }

  return (
    <AlertDialog
      open={app !== null}
      onOpenChange={(open) => {
        if (!open && !removing) {
          setError(null)
          onClose()
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>卸载「{app?.name}」？</AlertDialogTitle>
          <AlertDialogDescription>
            服务将停止，已安装的版本、配置、部署记录和事件将永久删除。重装需重新配置和授权。
            外部数据库{app?.project && "和源码工作区"}
            会保留，请先备份连接信息和加密密钥。
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel type="button" disabled={removing}>
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={removing}
            aria-busy={removing}
            onClick={() => app && void remove(app)}
          >
            {removing ? "卸载中…" : "卸载"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
