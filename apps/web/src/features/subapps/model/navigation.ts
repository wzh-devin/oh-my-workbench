import { createContext, useContext } from "react"
import type { NavigationApp } from "./types"
import {
  loadWorkbench,
  updateWorkbench,
  useWorkbench,
} from "@/features/workbench/model/store"

export const AppNavigationContext = createContext<{
  entries: NavigationApp[]
  loading: boolean
  error: string | null
  reload: () => Promise<void>
  refreshApps: () => Promise<void>
} | null>(null)

/** Resolve page routes independently of marketplace availability and workbench preferences. */
export function useAppNavigation() {
  const navigation = useContext(AppNavigationContext)
  if (!navigation) throw new Error("AppDirectoryProvider is required")
  return navigation
}

/** 只保存应用子域名，重新部署或改名后仍可沿用顺序。 */
export function saveSidebarAppOrder(sidebarAppOrder: string[]) {
  updateWorkbench((current) => ({
    ...current,
    preferences: { ...current.preferences, sidebarAppOrder },
  }))
}

/** 侧栏和排序设置共用可访问的应用，未排过序的新应用按「我的应用」顺序追加。 */
export function useSidebarApps() {
  const { entries, loading, error, reload } = useAppNavigation()
  const workbench = useWorkbench()
  const order = workbench.data.preferences.sidebarAppOrder
  const ranks = new Map(order.map((id, index) => [id, index]))
  const apps = [...entries].sort(
    (a, b) =>
      (ranks.get(a.id) ?? order.length) - (ranks.get(b.id) ?? order.length)
  )
  return {
    apps,
    hasCustomOrder: order.length > 0,
    loading: loading || workbench.status === "loading",
    error: workbench.status === "error" ? workbench.error : error,
    reload: workbench.status === "error" ? loadWorkbench : reload,
  }
}
