import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { CredentialDialog } from "./credential-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { SettingRow } from "@/features/settings/components/sections/setting-row"
import { accountSecurityApi } from "../api/account-security"
import { registerPasskey, supportsPlatformPasskey } from "../model/passkeys"

/** 管理当前站点用于身份验证的通行密钥。 */
export function AccountPasskeySettings() {
  const [status, setStatus] = useState<
    "loading" | "enabled" | "empty" | "unsupported" | "error"
  >("loading")
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      accountSecurityApi.passkeyStatus(controller.signal),
      supportsPlatformPasskey(),
    ])
      .then(([state, available]) => {
        if (!controller.signal.aborted)
          setStatus(
            state.enabled ? "enabled" : available ? "empty" : "unsupported"
          )
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setStatus("error")
          setError(
            failure instanceof Error ? failure.message : "通行密钥读取失败"
          )
        }
      })
    return () => controller.abort()
  }, [revision])
  /** 重新确认当前设备可用性和凭据状态。 */
  const refresh = () => {
    setStatus("loading")
    setError("")
    setRevision((value) => value + 1)
  }
  return (
    <>
      <SettingRow title="通行密钥" last>
        <div className="flex w-full flex-col gap-2">
          <div className="flex w-full flex-wrap items-center gap-2">
            {status === "loading" ? (
              <Skeleton
                role="status"
                className="h-5 w-16"
                aria-label="正在读取通行密钥"
              />
            ) : (
              <Badge
                variant={status === "enabled" ? "success-light" : "outline"}
              >
                {status === "enabled"
                  ? "已设置"
                  : status === "empty"
                    ? "未设置"
                    : status === "unsupported"
                      ? "设备不支持"
                      : "暂不可用"}
              </Badge>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="ml-auto"
              disabled={status === "loading" || status === "unsupported"}
              onClick={() =>
                status === "error" ? refresh() : setEditing(true)
              }
            >
              {status === "error"
                ? "重试"
                : status === "enabled"
                  ? "移除通行密钥"
                  : "设置通行密钥"}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </SettingRow>
      {editing && (
        <CredentialDialog
          removing={status === "enabled"}
          title={status === "enabled" ? "移除通行密钥" : "设置通行密钥"}
          action={status === "enabled" ? "移除" : "创建通行密钥"}
          onClose={() => setEditing(false)}
          onConfirm={async (password) => {
            if (status === "enabled")
              await accountSecurityApi.deletePasskey(password)
            else await registerPasskey(accountSecurityApi, password)
            toast.success(
              status === "enabled" ? "通行密钥已移除" : "通行密钥已设置"
            )
            setEditing(false)
            refresh()
          }}
        />
      )}
    </>
  )
}
