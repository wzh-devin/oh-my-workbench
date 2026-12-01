import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { modelApi, type ModelPreferences } from "../api/model-api"
import { useSettingsAction } from "../model/settings-state"

/** 默认偏好只在服务端确认后更新；并发失败保留原选择并提供重新读取入口。 */
export function useModelPreferences() {
  const [value, setValue] = useState<ModelPreferences>({
    defaultModelId: null,
    version: 0,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const request = useRef<AbortController | null>(null)
  const action = useSettingsAction()
  const load = useCallback(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    void modelApi
      .preferences(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setValue(result)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const message =
            error instanceof Error ? error.message : "读取默认模型失败"
          setError(message)
          toast.error(message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
  }, [])
  useEffect(() => {
    load()
    return () => request.current?.abort()
  }, [load])
  const reload = () => {
    action.cancel()
    setLoading(true)
    setError("")
    load()
  }
  const select = async (modelId: string) => {
    if (loading || action.pending || modelId === value.defaultModelId) return
    setError("")
    const result = await action.run((signal) =>
      modelApi.savePreferences(modelId, value.version, signal)
    )
    if (!result) return
    if ("error" in result) {
      setError(result.error)
      toast.error(result.error)
    } else {
      setValue(result.data)
      toast.success("默认模型已更新")
    }
  }
  return { ...value, loading, error, pending: action.pending, reload, select }
}
