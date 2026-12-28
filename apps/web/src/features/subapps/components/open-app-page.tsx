import { useEffect, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import { RefreshCwIcon } from "lucide-react"
import { Navigate, useParams, useSearchParams } from "react-router"

import { HeaderActions } from "@/components/app-shell/header-actions"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"

import { subAppsApi } from "../api/subapps-api"
import { useMarket } from "../model/market"
import { MARKET_PATH } from "../model/types"
import { useResource } from "../model/use-resource"
import { RegionError } from "./region-error"

/** 从已启用的安装记录解析入口，书签和历史导航也使用当前发布的页面路径。 */
export function EmbeddedAppPage() {
  const { installation } = useParams()
  const { entries, loading, error, reload } = useMarket()
  const entry = entries.find(
    (item) => item.external && item.installation === installation
  )
  if (!entry?.external || !entry.enabled || !entry.href) {
    if (loading)
      return (
        <Skeleton
          role="status"
          aria-label="正在读取应用入口"
          className="h-16 w-full"
        />
      )
    if (error)
      return <RegionError message={error} onRetry={() => void reload()} />
    return <Navigate to={MARKET_PATH} replace />
  }

  // 切换应用或重新发布时销毁旧文档，目录的普通刷新不打断正在编辑的内容。
  return (
    <AppFrame
      key={`${entry.installation}:${entry.deployment}`}
      app={entry.id}
      name={entry.name}
      installation={entry.installation}
      returnPath={
        new URL(entry.href, window.location.origin).searchParams.get(
          "return"
        ) ?? "/"
      }
    />
  )
}

/** 在子框架内兑换授权码，并通过浏览器配色偏好传递工作台主题。 */
function AppFrame({
  app,
  name,
  installation,
  returnPath,
}: {
  app: string
  name: string
  installation: string
  returnPath: string
}) {
  const {
    data,
    loading,
    error: authError,
    reload,
  } = useResource(
    (signal) => subAppsApi.authorize(app, returnPath, installation, signal),
    [app, returnPath, installation]
  )
  const [loaded, setLoaded] = useState(false)
  const [frameError, setFrameError] = useState<string | null>(null)

  const error = authError ?? frameError

  /** 重新授权前移除旧页面，避免重复使用已经兑换过的地址。 */
  function refresh() {
    setLoaded(false)
    setFrameError(null)
    void reload()
  }

  return (
    <>
      <title>{name} · 个人工作台</title>
      <HeaderActions>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`刷新${name}`}
          title={`刷新${name}`}
          className="mx-auto"
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCwIcon aria-hidden="true" />
        </Button>
      </HeaderActions>
      {error ? (
        <RegionError message={error} onRetry={refresh} />
      ) : (
        <div className="relative -m-4 flex min-h-0 min-w-0 flex-1">
          <AnimatePresence initial={false}>
            {!loaded && (
              <motion.div
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                role="status"
                aria-label={`正在加载${name}`}
                className="absolute inset-0 z-10 flex flex-col gap-4 bg-background p-4"
              >
                <Skeleton className="h-8 w-48" />
                <Skeleton className="w-full flex-1" />
              </motion.div>
            )}
          </AnimatePresence>
          {data && !loading && (
            <iframe
              title={name}
              className="min-h-0 min-w-0 flex-1 border-0 scheme-light dark:scheme-dark"
              src={data.url}
              sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="origin"
              onLoad={(event) => {
                // 正常子域文档不可跨域读取。旧网关会在会话失败时重定向回工作台。
                if (
                  event.currentTarget.contentDocument?.location.origin ===
                  window.location.origin
                ) {
                  setFrameError(
                    "应用返回了工作台，请确认网关支持内嵌访问后重试"
                  )
                  return
                }
                setLoaded(true)
              }}
            />
          )}
        </div>
      )}
    </>
  )
}

/** 子域名把未登录的访问者送到这里：换取一次性授权码后跳回应用。 */
export function OpenAppPage() {
  const [params] = useSearchParams()
  const app = params.get("app") ?? ""
  const installation = params.get("installation")
  const returnPath = params.get("return") ?? "/"
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    subAppsApi
      .authorize(app, returnPath, installation)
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
  }, [app, returnPath, installation, attempt])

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
