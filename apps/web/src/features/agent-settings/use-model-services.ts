import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import {
  modelApi,
  type CatalogModel,
  type Config,
  type Credential,
  type Model,
  type ModelDetail,
  type Provider,
  type ProviderDetail,
} from "./model-api"
import { PROVIDER_PRESETS, type ProviderPresetId } from "./provider-presets"
import { useSettingsAction } from "./settings-state"

type ProviderDraft = {
  id: string
  presetId: string
  name: string
  protocol: string
  baseUrl: string
  authType: "api_key" | "none"
  apiKey: string
  credentialConfigured: boolean
  enabled: boolean
}
type ModelDraft = {
  id: string
  providerId: string
  modelId: string
  name: string
  enabled: boolean
}
const blankProvider = (): ProviderDraft => ({
  id: "",
  presetId: "custom",
  name: "我的模型服务",
  protocol: "openai",
  baseUrl: "",
  authType: "api_key",
  apiKey: "",
  credentialConfigured: false,
  enabled: true,
})
const blankModel = (providerId: string): ModelDraft => ({
  id: "",
  providerId,
  modelId: "",
  name: "",
  enabled: true,
})
const stringField = (config: Config, key: string) =>
  typeof config[key] === "string" ? config[key] : ""
const validUrl = (value: string) => {
  try {
    const url = new URL(value)
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !/[?#\s]/.test(value)
    )
  } catch {
    return false
  }
}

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
        if (!controller.signal.aborted)
          setError(error instanceof Error ? error.message : "读取失败，请重试")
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

export const useModelServices = () => {
  const providerList = useRecords(modelApi.providers)
  const modelList = useRecords(modelApi.models)
  const formAction = useSettingsAction()
  const saveAction = useSettingsAction()
  const detailAction = useSettingsAction()
  const deleteAction = useSettingsAction()
  const catalogAction = useSettingsAction()
  const [editor, setEditor] = useState<"provider" | "model">("provider")
  const [open, setOpen] = useState(false)
  const [providerDraft, setProviderDraft] = useState(blankProvider)
  const [modelDraft, setModelDraft] = useState(() => blankModel(""))
  const [providerOriginal, setProviderOriginal] = useState<ProviderDetail>()
  const [modelOriginal, setModelOriginal] = useState<ModelDetail>()
  const [modelConfig, setModelConfig] = useState<Config>({})
  const [nameEdited, setNameEdited] = useState(false)
  const [verificationToken, setVerificationToken] = useState<string>()
  const [detailError, setDetailError] = useState("")
  const [catalogProviderId, updateCatalogProviderId] = useState("")
  const [catalog, setCatalog] = useState<CatalogModel[]>([])
  const [catalogError, setCatalogError] = useState("")
  const savedRecord = editor === "provider" ? providerOriginal : modelOriginal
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
  const connectedProviders = providers.filter(
    (provider) => provider.enabled && provider.connectionStatus === "success"
  )
  const catalogProvider =
    connectedProviders.find((provider) => provider.id === catalogProviderId) ??
    connectedProviders[0]
  const setCatalogProviderId = (id: string) => {
    catalogAction.cancel()
    setCatalog([])
    setCatalogError("")
    updateCatalogProviderId(id)
  }
  const providerReady = Boolean(
    providerDraft.name.trim() &&
    validUrl(providerDraft.baseUrl) &&
    (providerDraft.authType === "none" ||
      providerDraft.apiKey ||
      providerDraft.credentialConfigured) &&
    !/\s/.test(providerDraft.apiKey)
  )
  const modelReady = Boolean(
    providerList.data.some(
      (provider) => provider.id === modelDraft.providerId
    ) &&
    modelDraft.modelId &&
    !/\s/.test(modelDraft.modelId)
  )
  const modelChanged =
    !modelOriginal ||
    modelOriginal.providerId !== modelDraft.providerId ||
    modelOriginal.modelId !== modelDraft.modelId
  const canSave =
    !detailAction.pending &&
    !detailError &&
    (editor === "provider"
      ? providerReady
      : modelReady &&
        Boolean(modelDraft.name.trim()) &&
        (!modelChanged || Boolean(verificationToken)))
  const invalidate = () => {
    formAction.cancel()
    setVerificationToken(undefined)
  }
  const begin = (kind: "provider" | "model") => {
    invalidate()
    detailAction.cancel()
    setDetailError("")
    setProviderOriginal(undefined)
    setModelOriginal(undefined)
    setEditor(kind)
    setOpen(true)
  }
  const openProvider = async (provider?: Pick<Provider, "id" | "name">) => {
    if (saveAction.pending) return
    begin("provider")
    setProviderDraft({
      ...blankProvider(),
      ...(provider ? { id: provider.id, name: provider.name } : {}),
    })
    if (!provider) return
    const result = await detailAction.run((signal) =>
      modelApi.provider(provider.id, signal)
    )
    if (!result) return
    if ("error" in result) {
      setDetailError(result.error)
      return
    }
    const record = result.data
    setProviderOriginal(record)
    setProviderDraft({
      id: record.id,
      name: record.name,
      presetId: record.presetId,
      enabled: record.enabled,
      credentialConfigured: record.credentialConfigured,
      apiKey: "",
      protocol: stringField(record.config, "defaultProtocol"),
      baseUrl: stringField(record.config, "baseUrl"),
      authType: record.config.authType === "none" ? "none" : "api_key",
    })
  }
  const openModel = async (model?: Pick<Model, "id" | "name">) => {
    if (saveAction.pending) return
    if (!providerList.data.length) {
      void openProvider()
      return
    }
    begin("model")
    setNameEdited(Boolean(model))
    setModelConfig({})
    setModelDraft({
      ...blankModel(providerList.data[0].id),
      ...(model ? { id: model.id, name: model.name } : {}),
    })
    if (!model) return
    const result = await detailAction.run((signal) =>
      modelApi.model(model.id, signal)
    )
    if (!result) return
    if ("error" in result) {
      setDetailError(result.error)
      return
    }
    setModelOriginal(result.data)
    setModelDraft(result.data)
    setModelConfig(result.data.config)
  }
  const close = () => {
    if (saveAction.pending || deleteAction.pending) return
    invalidate()
    detailAction.cancel()
    setProviderDraft((current) => ({ ...current, apiKey: "" }))
    setOpen(false)
  }
  const selectPreset = (presetId: ProviderPresetId) => {
    const preset = PROVIDER_PRESETS.find((entry) => entry.id === presetId)
    if (!preset) return
    invalidate()
    setProviderDraft((current) => ({
      ...current,
      presetId,
      name: presetId === "custom" ? "我的模型服务" : preset.name,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      apiKey: "",
      authType: presetId === "ollama" ? "none" : "api_key",
    }))
  }
  const updateProvider = <K extends keyof ProviderDraft>(
    field: K,
    value: ProviderDraft[K]
  ) => {
    if (saveAction.pending) return
    if (field !== "name" && field !== "enabled") invalidate()
    setProviderDraft((current) => ({
      ...current,
      [field]: value,
      ...(field === "apiKey" && value ? { authType: "api_key" as const } : {}),
    }))
  }
  const updateModel = <K extends keyof ModelDraft>(
    field: K,
    value: ModelDraft[K]
  ) => {
    if (saveAction.pending) return
    if (field !== "name" && field !== "enabled") invalidate()
    if (field === "name") setNameEdited(true)
    setModelDraft((current) => ({
      ...current,
      [field]: value,
      ...(field === "modelId" && !nameEdited && typeof value === "string"
        ? { name: value.split("/").at(-1) ?? value }
        : {}),
    }))
  }
  const credential = (): Credential =>
    providerDraft.authType === "none"
      ? { operation: "clear" }
      : providerDraft.apiKey
        ? { operation: "replace", apiKey: providerDraft.apiKey }
        : { operation: "keep" }
  const providerConfig = (): Config => ({
    baseUrl: providerDraft.baseUrl.trim(),
    defaultProtocol: providerDraft.protocol,
    authType: providerDraft.authType,
    ...(!providerOriginal ? { timeoutMs: 60000 } : {}),
  })
  const modelInput = () => ({
    providerId: modelDraft.providerId,
    modelId: modelDraft.modelId,
    name: modelDraft.name.trim(),
    enabled: modelDraft.enabled,
  })
  const testCurrent = async () => {
    if (editor === "provider" ? !providerReady : !modelReady) return
    setVerificationToken(undefined)
    const result = await formAction.run((signal) =>
      editor === "provider"
        ? modelApi.testProvider(
            { ...providerOriginal?.config, ...providerConfig() },
            credential(),
            providerOriginal,
            signal
          )
        : modelApi.testModel(modelInput(), modelConfig, modelOriginal, signal)
    )
    if (!result) return
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    const check = result.data.checks.find(
      (entry) =>
        entry.name === (editor === "provider" ? "connection" : "generation")
    )
    if (
      check?.status !== "passed" ||
      (editor === "model" && !result.data.verificationToken)
    ) {
      toast.error(check?.message || "测试未通过")
      return
    }
    if (editor === "model") setVerificationToken(result.data.verificationToken)
    toast.success(editor === "provider" ? "连接成功" : "测试通过")
  }
  const save = async () => {
    if (!canSave || saveAction.pending || formAction.pending) return
    const result = await saveAction.run(async (signal) => {
      if (editor === "provider") {
        const input = {
          presetId: providerDraft.presetId,
          name: providerDraft.name.trim(),
          enabled: providerDraft.enabled,
          config: providerConfig(),
        }
        return providerOriginal
          ? modelApi.updateProvider(
              providerOriginal,
              input,
              credential(),
              signal
            )
          : modelApi.saveProvider(input, credential(), signal)
      }
      // 更新只提交可编辑字段，不回传 detail 中未编辑的 JSON 配置，避免覆盖扩展或损失大整数。
      return modelOriginal
        ? modelApi.updateModel(
            modelOriginal,
            modelInput(),
            verificationToken,
            signal
          )
        : modelApi.saveModel(
            modelInput(),
            modelConfig,
            verificationToken!,
            signal
          )
    })
    if (!result) return
    if ("error" in result) {
      toast.error(result.error, {
        action: {
          label: "重新加载",
          onClick: () =>
            editor === "provider"
              ? void openProvider(providerDraft.id ? providerDraft : undefined)
              : void openModel(modelDraft.id ? modelDraft : undefined),
        },
      })
      setVerificationToken(undefined)
      return
    }
    formAction.cancel()
    setVerificationToken(undefined)
    setProviderDraft((current) => ({ ...current, apiKey: "" }))
    setOpen(false)
    setCatalog([])
    toast.success("已保存")
    void providerList.reload()
    void modelList.reload()
  }
  const remove = async () => {
    if (!savedRecord || saveAction.pending || deleteAction.pending) return false
    const result = await deleteAction.run((signal) =>
      modelApi.remove(editor, savedRecord, signal)
    )
    if (!result) return false
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    invalidate()
    setProviderDraft((current) => ({ ...current, apiKey: "" }))
    setOpen(false)
    setCatalog([])
    providerList.reload()
    modelList.reload()
    return true
  }
  const fetchModels = async () => {
    if (!catalogProvider) return
    catalogAction.cancel()
    setCatalog([])
    setCatalogError("")
    const result = await catalogAction.run((signal) =>
      modelApi.catalog(catalogProvider.id, signal)
    )
    if (!result) return
    if ("error" in result) {
      setCatalogError(result.error)
      return
    }
    setCatalog(
      result.data.filter(
        (candidate) =>
          !modelList.data.some(
            (model) =>
              model.providerId === catalogProvider.id &&
              model.modelId === candidate.modelId
          )
      )
    )
  }
  const chooseCatalog = (model: CatalogModel) => {
    if (!catalogProvider) return
    begin("model")
    setNameEdited(true)
    setModelConfig(model.config)
    setModelDraft({
      ...blankModel(catalogProvider.id),
      modelId: model.modelId,
      name: model.name || model.modelId,
    })
  }
  return {
    providers,
    models: modelList.data,
    providerList,
    modelList,
    editor,
    open,
    providerDraft,
    modelDraft,
    formAction,
    saveAction,
    detailAction,
    detailError,
    savedRecord,
    remove,
    canSave,
    providerReady,
    modelReady,
    openProvider,
    openModel,
    close,
    selectPreset,
    updateProvider,
    updateModel,
    testCurrent,
    save,
    catalog,
    catalogError,
    catalogAction,
    catalogProvider,
    connectedProviders,
    setCatalogProviderId,
    fetchModels,
    chooseCatalog,
  }
}
