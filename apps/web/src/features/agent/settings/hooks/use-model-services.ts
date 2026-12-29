import { useCallback, useEffect, useRef, useState } from "react"
import {
  modelApi,
  type CatalogModel,
  type ProviderDetail,
  type Model,
} from "../api/model-api"
import { PROVIDER_PRESETS } from "../model/provider-presets"
import { useSettingsAction } from "../model/settings-state"

export type ServiceEntry = {
  key: string
  name: string
  presetId: string
  preset?: (typeof PROVIDER_PRESETS)[number]
  record?: ProviderDetail
  models: Model[]
  active: boolean
}

/** 两类列表独立加载、重试；新请求取消旧请求，卸载后不回填数据。 */
function useRecords<T extends { id: string }>(
  read: (signal: AbortSignal) => Promise<T[]>
) {
  const [data, setData] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const request = useRef<AbortController | null>(null)
  /** 取消上次请求，避免旧数据覆盖当前列表。 */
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
  /** 清除错误并重新请求记录。 */
  const reload = () => {
    setLoading(true)
    setError("")
    void load()
  }
  /** 只合并服务端已提交的记录，保留同一服务商下未提交的模型。 */
  const merge = (saved: T[]) => {
    setData((current) => {
      const records = new Map(current.map((item) => [item.id, item]))
      for (const item of saved) records.set(item.id, item)
      return Array.from(records.values())
    })
  }
  return { data, loading, error, reload, merge }
}

/** 将已保存连接与尚未配置的服务商合并，同一预设的多个连接仍各自独立。 */
export function useModelServices() {
  const providerList = useRecords(modelApi.providers)
  const modelList = useRecords(modelApi.models)
  const saveAction = useSettingsAction()
  // 页面内切换时复用已保存连接和匿名预览的目录。连接草稿只留在当前面板。
  const [catalogs, setCatalogs] = useState(new Map<string, CatalogModel[]>())
  /** 只保留上游元数据，每次渲染都用最新的本地开关和编辑结果合并。 */
  const rememberCatalog = useCallback((key: string, models: CatalogModel[]) => {
    setCatalogs((current) => new Map(current).set(key, models))
  }, [])
  const [selection, setSelection] = useState<{ key: string; view: string }>()
  const services: ServiceEntry[] = []
  const available = new Set<string>()
  for (const record of providerList.data) {
    const preset = PROVIDER_PRESETS.find((p) => p.id === record.presetId)
    const models = modelList.data.filter(
      (model) => model.providerId === record.id
    )
    services.push({
      key: record.id,
      name: record.name,
      presetId: record.presetId,
      preset,
      record,
      models,
      active: record.enabled && models.some((model) => model.enabled),
    })
    available.add(record.presetId)
  }
  for (const preset of PROVIDER_PRESETS) {
    const custom = preset.id === "custom"
    // 自定义连接仅在点击加号后占一行，保存后由持久化记录接替。
    if (custom ? selection?.key !== preset.id : available.has(preset.id))
      continue
    services.push({
      key: preset.id,
      name: custom ? "自定义服务商" : preset.name,
      presetId: preset.id,
      preset,
      models: [],
      active: false,
    })
  }
  const selected =
    services.find((s) => s.key === selection?.key) ??
    services.find((s) => s.active) ??
    services[0]
  const view = selection?.key === selected.key ? selection.view : selected.key
  /** 首次保存会把预设键替换为数据库 ID，保留面板实例才能保持查询和目录。 */
  function selectProvider(key: string, keepView = false) {
    // 首次保存自定义连接后再点加号，必须创建新的面板以清空上次的草稿。
    setSelection({
      key,
      view: keepView ? view : key === view ? key + "-new" : key,
    })
  }
  return {
    services,
    providerList,
    modelList,
    catalogs,
    rememberCatalog,
    saveAction,
    selected,
    view,
    selectProvider,
  }
}
