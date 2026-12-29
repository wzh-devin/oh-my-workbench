import { useEffect, useRef, useState } from "react"
import { onPageResume } from "@/lib/requests/page-resume"
import { onListRefresh } from "@/lib/requests/invalidation"
import { toast } from "sonner"
import { mailApi, type MessageQuery } from "../api/api"
import type { Message } from "../model/model"

/** 前台切换条件显示骨架；后台失效刷新保留结果，取消旧请求以防覆盖新页。 */
export function useMessagePage(
  scope: MessageQuery,
  revision: number,
  enabled: boolean,
  onPageEmpty?: () => void,
  identity: string | null = null
) {
  const [result, setResult] = useState({
    messages: [] as Message[],
    total: 0,
    identity,
    key: "",
  })
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [retry, setRetry] = useState(0)
  useEffect(() => onListRefresh("mail", () => setRetry((n) => n + 1)), [])
  useEffect(() => onPageResume(() => setRetry((n) => n + 1)), [])
  const key = JSON.stringify(scope)
  const anchors = useRef({ scope: "", pages: new Map<number, string>() })
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const timer = window.setTimeout(
      () => {
        const input = JSON.parse(key) as MessageQuery
        const scopeKey = JSON.stringify({ identity, ...input, page: 0 })
        if (anchors.current.scope !== scopeKey)
          anchors.current = { scope: scopeKey, pages: new Map() }
        const afterId = anchors.current.pages.get(input.page)
        void mailApi.page({ ...input, afterId }, controller.signal).then(
          (data) => {
            if (controller.signal.aborted) return
            if (data.nextAfter)
              anchors.current.pages.set(input.page + 1, data.nextAfter)
            setResult({ ...data, identity, key })
            toast.dismiss("mail-query")
            setStatus("ready")
            if (!data.messages.length && data.total > 0 && input.page > 1)
              onPageEmpty?.()
          },
          (error: unknown) => {
            if (controller.signal.aborted) return
            setResult((previous) =>
              previous.key === key && previous.identity === identity
                ? previous
                : { messages: [], total: 0, key, identity }
            )
            setStatus("error")
            toast.error(
              error instanceof Error ? error.message : "读取邮件失败",
              {
                id: "mail-query",
                action: {
                  label: "重试",
                  onClick: () => setRetry((n) => n + 1),
                },
              }
            )
          }
        )
      },
      scope.searchText ? 200 : 0
    )
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [key, revision, enabled, retry, onPageEmpty, identity, scope.searchText])
  // 翻页或切换筛选时立即撤下旧行，避免防抖期间新页码对应旧邮件。
  const current = result.identity === identity && result.key === key
  return {
    result: current
      ? result
      : {
          messages: [],
          total: result.identity === identity ? result.total : 0,
        },
    status: current ? status : ("loading" as const),
    retry: () => setRetry((n) => n + 1),
  }
}
