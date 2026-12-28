import { useCallback, useEffect, useRef, useState } from "react"

type ResourceState<T> = {
  key: string
  data: T | null
  error: string | null
  loading: boolean
}

/**
 * 加载一个只读资源。deps 变化时重新加载并取消上一次请求；reload 保留旧数据直到新数据返回，
 * 完成后 resolve，便于调用方在操作后等待刷新。
 */
export function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[]
) {
  const key = JSON.stringify(deps)
  const [state, setState] = useState<ResourceState<T>>({
    key: "",
    data: null,
    error: null,
    loading: true,
  })
  const loadRef = useRef(load)
  const controller = useRef<AbortController | null>(null)

  useEffect(() => {
    loadRef.current = load
  })

  // State changes only after the request settles, so starting a load never re-renders synchronously.
  const run = useCallback(async (forKey: string) => {
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    try {
      const data = await loadRef.current(current.signal)
      if (!current.signal.aborted)
        setState({ key: forKey, data, error: null, loading: false })
    } catch (err: unknown) {
      if (!current.signal.aborted)
        setState((prev) => ({
          key: forKey,
          data: prev.key === forKey ? prev.data : null,
          error: err instanceof Error ? err.message : "加载失败，请重试",
          loading: false,
        }))
    }
  }, [])

  useEffect(() => {
    void run(key)
    return () => controller.current?.abort()
  }, [key, run])

  const reload = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }))
    await run(key)
  }, [key, run])

  /** Apply a confirmed mutation without allowing an older read to overwrite it. */
  const replace = useCallback(
    (data: T) => {
      controller.current?.abort()
      setState({ key, data, error: null, loading: false })
    },
    [key]
  )

  // Data from other deps is stale; until the new request settles the region shows loading.
  const current = state.key === key
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: !current || state.loading,
    reload,
    replace,
  }
}
