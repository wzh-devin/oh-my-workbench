import { useEffect, useState } from "react"
import type { PaginationState } from "@tanstack/react-table"
import { onListRefresh } from "@/lib/requests/invalidation"
import { onPageResume } from "@/lib/requests/page-resume"
import { toast } from "sonner"
import { assetApi, type AssetQuery } from "../api/api"
import type { RemoteEntry } from "../model/model"
import { rememberEntries, useAssets } from "../model/store"

type Result = {
  scope: string
  revision: number
  page: number
  pageSize: number
  entries: RemoteEntry[]
  total: number
  status: "ready" | "error"
}

/** 两种布局共享服务端分页；切换目录、排序或筛选时从第一页开始。 */
export function useAssetQuery(input: AssetQuery, enabled: boolean) {
  const { userId, revision } = useAssets()
  const scope = JSON.stringify([userId, input])
  const [query, setQuery] = useState(scope)
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 15,
  })
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result>()
  const { pageIndex: page, pageSize } = pagination
  // 在发出新查询前重置页码，避免先请求旧页再跳回第一页。
  if (scope !== query) {
    setQuery(scope)
    setPagination({ pageIndex: 0, pageSize })
  }

  useEffect(() => onPageResume(() => setAttempt((n) => n + 1)), [])
  useEffect(() => onListRefresh("assets", () => setAttempt((n) => n + 1)), [])
  useEffect(() => {
    if (!userId || !enabled) return
    const owner = userId
    const controller = new AbortController()
    const [, filters] = JSON.parse(scope) as [string, AssetQuery]
    const request = { ...filters, pageNum: page + 1, pageSize }
    const identity = { scope, revision, page, pageSize }
    let pending = false
    let reading = false
    let timer: ReturnType<typeof setTimeout>
    /** 只轮询当前页待生成的缩略图，后台读取失败时保留原有内容。 */
    async function read(background = false) {
      if (reading || controller.signal.aborted) return
      reading = true
      try {
        const { entries, total } = await assetApi.page(
          request,
          controller.signal
        )
        if (controller.signal.aborted) return
        const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1)
        // 删除或移走末页最后一条后直接回到新的末页。
        if (page > lastPage) {
          setPagination({ pageIndex: lastPage, pageSize })
          return
        }
        pending = entries.some(
          ({ thumbnail }) =>
            thumbnail?.status === "queued" || thumbnail?.status === "rendering"
        )
        rememberEntries(entries, owner, true)
        setResult({ ...identity, entries, total, status: "ready" })
        toast.dismiss("asset-query")
      } catch (error) {
        if (controller.signal.aborted || background) return
        setResult({ ...identity, entries: [], total: 0, status: "error" })
        toast.error(error instanceof Error ? error.message : "文件读取失败", {
          id: "asset-query",
        })
      } finally {
        reading = false
        if (pending && !document.hidden && !controller.signal.aborted)
          timer = setTimeout(() => void read(true), 5000)
      }
    }
    /** 隐藏时暂停轮询，重新可见时立即检查当前页。 */
    function visible() {
      if (!pending) return
      clearTimeout(timer)
      if (!document.hidden) void read(true)
    }
    timer = setTimeout(() => void read(), filters.search ? 150 : 0)
    document.addEventListener("visibilitychange", visible)
    return () => {
      clearTimeout(timer)
      controller.abort()
      document.removeEventListener("visibilitychange", visible)
    }
  }, [scope, page, pageSize, enabled, userId, revision, attempt])
  const sameQuery = result?.scope === scope
  const current =
    sameQuery &&
    result.revision === revision &&
    result.page === page &&
    result.pageSize === pageSize
      ? result
      : undefined
  return {
    entries: current?.entries ?? [],
    status: current?.status ?? "loading",
    total: sameQuery ? result.total : 0,
    pagination,
    setPagination,
    retry: () => setAttempt((n) => n + 1),
  }
}
