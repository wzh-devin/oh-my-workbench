import { useEffect, useState } from "react"
import { chatApi, type SessionSummary } from "../api/chat-api"

type SessionHistoryOptions = {
  archived?: boolean
  enabled?: boolean
}

/** 按游标分页加载活跃会话或归档桶会话，并提供本地乐观增删与重试能力。 */
export function useSessionHistory(options: SessionHistoryOptions = {}) {
  const { archived = false, enabled = true } = options
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [page, setPage] = useState({ cursor: "", version: 0 })
  const [nextCursor, setNextCursor] = useState("")
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    void chatApi.list(page.cursor, signal, archived).then(
      (result) => {
        if (signal.aborted) return
        setSessions((previous) => {
          const base = page.cursor ? previous : []
          const byId = new Map(base.map((item) => [item.id, item]))
          for (const item of result.items) byId.set(item.id, item)
          return Array.from(byId.values())
        })
        setNextCursor(result.nextCursor)
        setLoading(false)
      },
      (cause: Error) => {
        if (signal.aborted) return
        setError(cause.message)
        setLoading(false)
      }
    )
    return () => controller.abort()
  }, [archived, enabled, page])

  const loadMore = () => {
    if (!nextCursor || loading) return
    setLoading(true)
    setError("")
    setPage((current) => ({ cursor: nextCursor, version: current.version }))
  }

  const retry = () => {
    setLoading(true)
    setError("")
    setPage((current) => ({ cursor: current.cursor, version: current.version + 1 }))
  }

  const refresh = () => {
    setLoading(true)
    setError("")
    setPage((current) => ({ cursor: "", version: current.version + 1 }))
  }

  const removeLocal = (id: string) => {
    setSessions((previous) => previous.filter((item) => item.id !== id))
  }

  const prependLocal = (record: SessionSummary) => {
    setSessions((previous) => [
      record,
      ...previous.filter((item) => item.id !== record.id),
    ])
  }

  return {
    sessions,
    loading,
    error,
    hasMore: Boolean(nextCursor),
    loadMore,
    retry,
    refresh,
    removeLocal,
    prependLocal,
  }
}
