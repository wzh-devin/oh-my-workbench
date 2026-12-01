import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { settingsClient } from "../api/settings-client"
import type { Plugin } from "../components/plugins/plugin-catalog"

/** 统一异步动作的防重复、取消与卸载清理，业务反馈由调用页面负责。 */
export const useSettingsAction = () => {
  const request = useRef<AbortController | null>(null)
  const [pending, setPending] = useState(false)
  useEffect(
    () => () => {
      request.current?.abort()
      request.current = null
    },
    []
  )
  const cancel = useCallback(() => {
    request.current?.abort()
    request.current = null
    setPending(false)
  }, [])
  const run = useCallback(
    async <T,>(
      work: (signal: AbortSignal) => Promise<T>
    ): Promise<{ data: T } | { error: string } | null> => {
      if (request.current) return null
      const controller = new AbortController()
      request.current = controller
      setPending(true)
      try {
        const data = await work(controller.signal)
        return controller.signal.aborted ? null : { data }
      } catch (error) {
        return controller.signal.aborted
          ? null
          : {
              error:
                error instanceof Error ? error.message : "操作失败，请重试。",
            }
      } finally {
        if (request.current === controller) {
          request.current = null
          setPending(false)
        }
      }
    },
    []
  )
  return { pending, run, cancel }
}

const useSettingsState = (client: typeof settingsClient) => {
  const [installations, setInstallations] = useState<
    Record<string, { enabled: boolean }>
  >({})
  const [customPlugins, setCustomPlugins] = useState<Plugin[]>([])
  return {
    client,
    installations,
    setInstallations,
    customPlugins,
    setCustomPlugins,
  }
}
const SettingsContext = createContext<ReturnType<
  typeof useSettingsState
> | null>(null)

/** 设置路由内共享插件与存储状态；模型配置由页面按需读取真实 API。 */
export function AgentSettingsProvider({
  children,
  client = settingsClient,
}: {
  children: ReactNode
  client?: typeof settingsClient
}) {
  const state = useSettingsState(client)
  return (
    <SettingsContext.Provider value={state}>
      {children}
    </SettingsContext.Provider>
  )
}

/** 读取插件与存储设置状态。 */
export const useAgentSettings = () => {
  const state = useContext(SettingsContext)
  if (!state) throw new Error("Agent 设置需要在设置 Provider 内使用")
  return state
}
