import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useReducer,
  type ReactNode,
} from "react"
import { AppNavigationContext } from "./navigation"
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

/** Keep navigation and marketplace reads independent while sharing deployment invalidations. */
export function AppDirectoryProvider({ children }: { children: ReactNode }) {
  const navigation = useResource(subAppsApi.navigation, [])
  const reloadNavigation = navigation.reload
  const {
    data,
    error,
    loading,
    reload: reloadMarket,
    replace,
  } = useResource(subAppsApi.market, [])
  /** A failed market request must never hide or delay a working route. */
  const reload = useCallback(async () => {
    await Promise.all([reloadNavigation(), reloadMarket()])
  }, [reloadNavigation, reloadMarket])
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
      if (revision === invalidations.current) {
        replace(snapshot)
        await reloadNavigation()
      } else await reload()
    } catch (cause) {
      await reload()
      throw cause
    } finally {
      updates.current?.postMessage(entry.id)
    }
  }
  return (
    <AppNavigationContext.Provider
      value={{
        entries: navigation.data ?? [],
        loading: navigation.loading && !navigation.data,
        error: navigation.error,
        reload: reloadNavigation,
        refreshApps: refreshMarket,
      }}
    >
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
    </AppNavigationContext.Provider>
  )
}

/** Read the catalog inside the authenticated layout. */
export function useMarket() {
  const market = useContext(MarketContext)
  if (!market) throw new Error("AppDirectoryProvider is required")
  return market
}
