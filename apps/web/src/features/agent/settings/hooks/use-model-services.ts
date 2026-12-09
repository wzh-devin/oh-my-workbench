import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { modelApi, type Config } from "../api/model-api"
import { useModelPreferences } from "./use-model-preferences"

const stringField = (config: Config, key: string) =>
  typeof config[key] === "string" ? config[key] : ""

/** 两类列表独立加载、重试；新请求取消旧请求，卸载后不回填数据。 */
function useRecords<T>(read: (signal: AbortSignal) => Promise<T[]>) {
  const [data, setData] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const request = useRef<AbortController | null>(null)
  const load = useCallback(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    void read(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const message =
            error instanceof Error ? error.message : "读取失败，请重试"
          setError(message)
          toast.error(message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
  }, [read])
  useEffect(() => {
    void load()
    return () => request.current?.abort()
  }, [load])
  const reload = () => {
    setLoading(true)
    setError("")
    void load()
  }
  return { data, loading, error, reload }
}

export function useModelServices() {
  const preferences = useModelPreferences()
  const providerList = useRecords(modelApi.providers)
  const modelList = useRecords(modelApi.models)
  const providers = providerList.data.map((provider) => {
    const checks = provider.validation.checks
    const connection =
      checks && typeof checks === "object" && "connection" in checks
        ? checks.connection
        : null
    const status =
      connection && typeof connection === "object" && "status" in connection
        ? connection.status
        : null
    const current =
      provider.validation.providerRevision === provider.configRevision
    return {
      ...provider,
      baseUrl: stringField(provider.config, "baseUrl"),
      connectionStatus:
        current && status === "passed"
          ? "success"
          : current && status === "failed"
            ? "error"
            : "untested",
    }
  })
  return {
    preferences,
    providers,
    models: modelList.data,
    providerList,
    modelList,
  }
}
