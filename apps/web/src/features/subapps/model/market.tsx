import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useReducer,
  type ReactNode,
} from "react"
import {
  loadWorkbench,
  updateWorkbench,
  useWorkbench,
} from "@/features/workbench/model/store"
import { subAppsApi } from "../api/subapps-api"
import { ACTIVITY_CAPABILITY, ACTION_EFFECT, type MarketEntry } from "./types"
import { useResource } from "./use-resource"
const channelName = "workbench:market"
const MarketContext = createContext<{
  entries: MarketEntry[]
  activityLinks: ReadonlyMap<string, string>
  signature: string
  hasActivity: boolean
  loading: boolean
  error: string | null
  reload: () => Promise<void>
  refreshMarket: () => Promise<void>
  setEnabled: (entry: MarketEntry, enabled: boolean) => Promise<void>
} | null>(null)

/** Keep routes, navigation, sessions and tool discovery on the same server snapshot. */
export function MarketProvider({ children }: { children: ReactNode }) {
  const { data, error, loading, reload, replace } = useResource(
    subAppsApi.market,
    []
  )
  // 同一安装重新发布后，菜单可能没变，但操作声明和授权已经变化。
  const [revision, invalidateActions] = useReducer((n: number) => n + 1, 0)
  const invalidations = useRef(0)
  const updates = useRef<BroadcastChannel | null>(null)
  // Ambiguous providers are excluded, matching workbench operation dispatch.
  const activityLinks = useMemo(() => {
    const links = new Map<string, string>()
    for (const capability of Object.values(ACTIVITY_CAPABILITY)) {
      const matches = data?.filter(
        (entry) =>
          entry.enabled &&
          entry.capabilities?.[capability] === ACTION_EFFECT.READ
      )
      if (matches?.length === 1 && matches[0].href)
        links.set(capability, matches[0].href)
    }
    return links
  }, [data])
  useEffect(() => {
    const channel = new BroadcastChannel(channelName)
    updates.current = channel
    const refresh = () => void reload()
    channel.onmessage = () => {
      invalidations.current++
      invalidateActions()
      refresh()
    }
    window.addEventListener("focus", refresh)
    window.addEventListener("pageshow", refresh)
    return () => {
      updates.current = null
      channel.close()
      window.removeEventListener("focus", refresh)
      window.removeEventListener("pageshow", refresh)
    }
  }, [reload])

  /** Refresh other tabs after changes made outside the market list. */
  const refreshMarket = async () => {
    invalidateActions()
    updates.current?.postMessage(channelName)
    await reload()
  }
  /** Reconcile even when a save response is lost after commit. */
  const setEnabled = async (entry: MarketEntry, next: boolean) => {
    const revision = invalidations.current
    try {
      if (!entry.system) {
        await subAppsApi.setStopped(entry.installation, !next)
        await reload()
        return
      }
      const snapshot = await subAppsApi.setEnabled(entry.id, next)
      // A change from another tab can race the response even if both saves succeeded.
      if (revision === invalidations.current) replace(snapshot)
      else await reload()
    } catch (cause) {
      await reload()
      throw cause
    } finally {
      updates.current?.postMessage(entry.id)
    }
  }
  return (
    <MarketContext.Provider
      value={{
        entries: data ?? [],
        activityLinks,
        signature:
          revision +
          ":" +
          (data ?? [])
            .filter((item) => item.enabled)
            .map((item) =>
              item.installation
                ? [
                    item.installation,
                    item.deployment,
                    JSON.stringify(item.capabilities),
                  ].join("/")
                : item.id
            )
            .join(","),
        hasActivity: activityLinks.size > 0,
        loading: loading && !data,
        error,
        reload,
        refreshMarket,
        setEnabled,
      }}
    >
      {children}
    </MarketContext.Provider>
  )
}

/** Read the catalog inside the authenticated layout. */
export function useMarket() {
  const market = useContext(MarketContext)
  if (!market) throw new Error("MarketProvider is required")
  return market
}

/** 只保存应用目录键，重新部署或改名后仍可沿用顺序。 */
export function saveSidebarAppOrder(sidebarAppOrder: string[]) {
  updateWorkbench((current) => ({
    ...current,
    preferences: { ...current.preferences, sidebarAppOrder },
  }))
}

/** 侧栏和排序设置共用可访问的应用，未排过序的新应用按目录顺序追加。 */
export function useSidebarApps() {
  const { entries, loading, error, reload } = useMarket()
  const workbench = useWorkbench()
  const order = workbench.data.preferences.sidebarAppOrder
  const ranks = new Map(order.map((id, index) => [id, index]))
  const apps = entries
    .filter((entry) => entry.enabled && entry.href)
    .sort(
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
