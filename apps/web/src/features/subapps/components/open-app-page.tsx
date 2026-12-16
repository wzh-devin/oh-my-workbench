import { useEffect, useState } from "react"
import { useSearchParams } from "react-router"

import { Spinner } from "@/components/ui/spinner"

import { subAppsApi } from "../api/subapps-api"
import { RegionError } from "./region-error"

/** 子域名把未登录的访问者送到这里：换取一次性授权码后跳回应用。 */
export function OpenAppPage() {
  const [params] = useSearchParams()
  const app = params.get("app") ?? ""
  const returnPath = params.get("return") ?? "/"
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    subAppsApi
      .authorize(app, returnPath)
      .then(({ url }) => {
        if (!cancelled) window.location.replace(url)
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : "无法打开应用")
      })
    return () => {
      cancelled = true
    }
  }, [app, returnPath, attempt])

  return (
    <div className="flex h-full items-center justify-center p-6">
      <title>打开应用 · 个人工作台</title>
      {error ? (
        <div className="w-full max-w-md">
          <RegionError
            message={error}
            onRetry={() => {
              setError(null)
              setAttempt((n) => n + 1)
            }}
          />
        </div>
      ) : (
        <div
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Spinner />
          正在打开 {app}…
        </div>
      )}
    </div>
  )
}
