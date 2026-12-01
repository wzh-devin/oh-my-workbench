import { useEffect, useState } from "react"
import { chatApi, type SessionSummary } from "./chat-api"

export function useSessionHistory() {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [page, setPage] = useState({ cursor: "" })
  const [nextCursor, setNextCursor] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void chatApi.list(page.cursor, signal).then(
      (result) => {
        if (signal.aborted) return
        setSessions((previous) => {
          const byId = new Map(previous.map((item) => [item.id, item]))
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
  }, [page])

  function load(cursor: string) {
    setLoading(true)
    setError("")
    setPage({ cursor })
  }
  return {
    sessions,
    loading,
    error,
    nextCursor,
    loadMore: () => load(nextCursor),
    retry: () => load(page.cursor),
  }
}
