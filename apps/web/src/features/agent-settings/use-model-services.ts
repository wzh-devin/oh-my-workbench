import { useState } from "react"
import { toast } from "sonner"
import { type ModelConfig, type ProviderConfig } from "./preview-client"
import { PROVIDER_PRESETS, type ProviderPresetId } from "./provider-presets"
import { useAgentSettings, useSettingsAction } from "./settings-state"

type ProviderDraft = {
  id: string
  presetId: ProviderPresetId
  name: string
  protocol: string
  baseUrl: string
  apiKey: string
}
type ModelDraft = {
  id: string
  providerId: string
  modelId: string
  name: string
}
type TestResult = { status: "idle" | "success" | "error"; message: string }
const blankProvider = (): ProviderDraft => ({
  id: "",
  presetId: "custom",
  name: "我的模型服务",
  protocol: "openai",
  baseUrl: "",
  apiKey: "",
})
const blankModel = (providerId: string): ModelDraft => ({
  id: "",
  providerId,
  modelId: "",
  name: "",
})
const validUrl = (value: string) => {
  try {
    const url = new URL(value)
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}

/** 编排前置条件、表单自动命名、按 ID 测试与保存；预览结果不进入 Runtime。 */
export const useModelServices = () => {
  const settings = useAgentSettings()
  const formAction = useSettingsAction()
  const catalogAction = useSettingsAction()
  const [editor, setEditor] = useState<"provider" | "model">("provider")
  const [open, setOpen] = useState(false)
  const [providerDraft, setProviderDraft] = useState(blankProvider)
  const [modelDraft, setModelDraft] = useState(() => blankModel(""))
  const [nameEdited, setNameEdited] = useState(false)
  const [test, setTest] = useState<TestResult>({ status: "idle", message: "" })
  const [catalogError, setCatalogError] = useState("")
  const [catalogProviderId, setCatalogProviderId] = useState("")
  const connectedProviders = settings.providers.filter(
    (provider) => provider.previewConnection === "success"
  )
  const catalogProvider =
    connectedProviders.find((provider) => provider.id === catalogProviderId) ??
    connectedProviders[0]
  const providerReady = Boolean(
    providerDraft.name.trim() &&
    providerDraft.apiKey.trim() &&
    validUrl(providerDraft.baseUrl)
  )
  const modelReady = Boolean(
    settings.providers.some(
      (provider) => provider.id === modelDraft.providerId
    ) &&
    modelDraft.modelId.trim() &&
    !/\s/.test(modelDraft.modelId)
  )
  const providerReason = !providerDraft.apiKey.trim()
    ? ""
    : !validUrl(providerDraft.baseUrl)
      ? "请填写完整的 HTTP 或 HTTPS 地址"
      : !providerDraft.name.trim()
        ? "请填写名称"
        : "可先保存；连接测试不代替具体模型测试。"

  /** 修改测试条件即取消旧请求，禁止旧结果验证新输入。 */
  const invalidate = () => {
    formAction.cancel()
    setTest({ status: "idle", message: "" })
  }
  const openProvider = (provider?: ProviderConfig) => {
    invalidate()
    setNameEdited(Boolean(provider))
    setProviderDraft(provider ? { ...provider, apiKey: "" } : blankProvider())
    setEditor("provider")
    setOpen(true)
  }
  const openModel = (model?: ModelConfig) => {
    if (!settings.providers.length) {
      openProvider()
      return
    }
    invalidate()
    setNameEdited(Boolean(model))
    setModelDraft(model ?? blankModel(settings.providers[0].id))
    setEditor("model")
    setOpen(true)
  }
  const close = () => {
    invalidate()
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
    }))
  }
  const updateProvider = (
    field: "name" | "protocol" | "baseUrl" | "apiKey",
    value: string
  ) => {
    if (field !== "name") invalidate()
    setProviderDraft((current) => ({
      ...current,
      [field]: value,
    }))
  }
  const updateModel = (field: keyof ModelDraft, value: string) => {
    if (field !== "name") invalidate()
    if (field === "name") setNameEdited(true)
    setModelDraft((current) => ({
      ...current,
      [field]: value,
      ...(field === "modelId" && !nameEdited
        ? { name: value.split("/").at(-1) ?? value }
        : {}),
    }))
  }

  /** 测试仅使用当前输入，失败保持表单，过期响应不覆盖新输入。 */
  const testCurrent = async () => {
    if (editor === "provider" ? !providerReady : !modelReady) return
    setTest({ status: "idle", message: "" })
    const result = await formAction.run((signal) =>
      editor === "provider"
        ? settings.client.testProvider(providerDraft.baseUrl, signal)
        : settings.client.testModel(modelDraft.modelId, signal)
    )
    if (!result) return
    setTest(
      "error" in result
        ? { status: "error", message: result.error }
        : {
            status: "success",
            message: "",
          }
    )
  }
  const save = () => {
    if (formAction.pending) return
    if (editor === "provider") {
      if (!providerReady) return
      const provider: ProviderConfig = {
        id: providerDraft.id || crypto.randomUUID(),
        presetId: providerDraft.presetId,
        name: providerDraft.name.trim(),
        protocol: providerDraft.protocol,
        baseUrl: providerDraft.baseUrl.trim(),
        credentialConfigured: true,
        previewConnection: test.status === "idle" ? "untested" : test.status,
      }
      settings.setProviders((current) => [
        ...current.filter((entry) => entry.id !== provider.id),
        provider,
      ])
      // 凭据不留在预览状态中，编辑后保守地要求关联模型重新测试。
      if (providerDraft.id) {
        settings.setModels((current) =>
          current.map((model) =>
            model.providerId === provider.id
              ? { ...model, previewVerified: false }
              : model
          )
        )
        if (
          settings.models.find(
            (model) => model.id === settings.previewDefaultModelId
          )?.providerId === provider.id
        )
          settings.setPreviewDefaultModelId("")
      }
    } else {
      if (!modelReady || !modelDraft.name.trim() || test.status !== "success")
        return
      settings.setModels((current) => {
        const existing = current.find(
          (entry) =>
            entry.providerId === modelDraft.providerId &&
            entry.modelId === modelDraft.modelId.trim()
        )
        const model = {
          ...modelDraft,
          id: modelDraft.id || existing?.id || crypto.randomUUID(),
          modelId: modelDraft.modelId.trim(),
          name: modelDraft.name.trim(),
          previewVerified: true,
        }
        return [...current.filter((entry) => entry.id !== model.id), model]
      })
    }
    close()
    toast.success("已保存")
  }

  /** 项目维护的预览目录只登记模型；各模型仍需单独测试后才能选为默认。 */
  const fetchModels = async () => {
    if (!catalogProvider) return
    setCatalogError("")
    const result = await catalogAction.run((signal) =>
      settings.client.models(signal)
    )
    if (!result) return
    if ("error" in result) {
      setCatalogError(result.error)
      return
    }
    settings.setModels((current) => [
      ...current,
      ...result.data
        .filter(
          (model) =>
            !current.some(
              (entry) =>
                entry.providerId === catalogProvider.id &&
                entry.modelId === model.modelId
            )
        )
        .map((model) => ({
          ...model,
          providerId: catalogProvider.id,
          id: crypto.randomUUID(),
          previewVerified: false,
        })),
    ])
  }
  return {
    ...settings,
    editor,
    open,
    providerDraft,
    modelDraft,
    test,
    nameEdited,
    formAction,
    catalogAction,
    catalogError,
    catalogProvider,
    connectedProviders,
    setCatalogProviderId,
    providerReady,
    modelReady,
    providerReason,
    openProvider,
    openModel,
    close,
    updateProvider,
    selectPreset,
    updateModel,
    testCurrent,
    save,
    fetchModels,
  }
}
