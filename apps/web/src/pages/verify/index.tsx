import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  verificationApi,
  type Verification,
} from "@/features/settings/api/account-security"
import { UnlockDialog } from "@/features/settings/components/unlock-dialog"
import { verifyPasskey } from "@/features/settings/model/passkeys"

/** Verify the account in the platform window. Only the registered app origin receives the result. */
export default function VerifyApplication() {
  const [api] = useState(() => {
    const params = new URLSearchParams(window.location.hash.slice(1))
    return verificationApi(
      params.get("session") ?? "",
      params.get("challenge") ?? ""
    )
  })
  const [status, setStatus] = useState<{ enabled: boolean; origin: string }>()
  const [error, setError] = useState("")
  const [revision, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void api
      .passkeyStatus(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setStatus(result)
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(failure instanceof Error ? failure.message : "验证请求失败")
      })
    return () => controller.abort()
  }, [api, revision])

  /** Never let the opener select a destination or receive an account credential. */
  function finish(result: Verification) {
    if (
      result.origin !== status?.origin ||
      !window.opener ||
      window.opener.closed
    )
      throw new Error("应用已关闭或变更，请重新验证")
    window.opener.postMessage({ proof: result.proof }, result.origin)
  }
  if (!window.opener || window.top !== window.self)
    return <main className="p-6 text-sm">请从应用内发起验证</main>
  if (error)
    return (
      <main className="flex flex-col items-center gap-3 p-6">
        <p role="alert">{error}</p>
        <Button
          onClick={() => {
            setError("")
            retry((n) => n + 1)
          }}
        >
          重试
        </Button>
      </main>
    )
  if (!status)
    return (
      <Skeleton
        className="m-6 h-24"
        role="status"
        aria-label="正在确认应用来源"
      />
    )
  return (
    <UnlockDialog
      title={"验证访问 · " + new URL(status.origin).host}
      api={api}
      status={status}
      onCancel={() => window.close()}
      onClose={() => window.close()}
      onUnlock={async (password) => finish(await api.password(password))}
      onPasskey={async () => finish(await verifyPasskey(api))}
    />
  )
}
