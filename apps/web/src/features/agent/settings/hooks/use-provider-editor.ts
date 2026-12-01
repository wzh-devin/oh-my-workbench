import { useState } from "react"
import { toast } from "sonner"
import {
  modelApi,
  type Config,
  type Credential,
  type Provider,
  type ProviderDetail,
} from "../api/model-api"
import { PROVIDER_PRESETS, type ProviderPresetId } from "../model/provider-presets"
import { useSettingsAction } from "../model/settings-state"
import type { useModelServices } from "./use-model-services"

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
const stringField = (config: Config, key: string) =>
  typeof config[key] === "string" ? config[key] : ""
const fromRecord = (record: ProviderDetail): ProviderDraft => ({
  id: record.id,
  presetId: record.presetId,
  name: record.name,
  protocol: stringField(record.config, "defaultProtocol"),
  baseUrl: stringField(record.config, "baseUrl"),
  authType: record.config.authType === "none" ? "none" : "api_key",
  apiKey: "",
  credentialConfigured: record.credentialConfigured,
  enabled: record.enabled,
})
const validUrl = (value: string) => {
  try {
    const url = new URL(value)
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !/[?#\s]/.test(value)
    )
  } catch {
    return false
  }
}

/** 只管理服务商表单/连接测试；父子草稿的验证和统一保存由 workspace 编排。 */
export function useProviderEditor(state: ReturnType<typeof useModelServices>) {
  const [providerDraft, setProviderDraft] = useState(blankProvider),
    [savedRecord, setSavedRecord] = useState<ProviderDetail>(),
    [open, setOpen] = useState(false)
  const [detailError, setDetailError] = useState(""),
    [deleteError, setDeleteError] = useState("")
  const detailAction = useSettingsAction(),
    formAction = useSettingsAction(),
    deleteAction = useSettingsAction()
  const openProvider = async (provider?: Pick<Provider, "id" | "name">) => {
    detailAction.cancel()
    formAction.cancel()
    setDetailError("")
    setDeleteError("")
    setSavedRecord(undefined)
    setProviderDraft({
      ...blankProvider(),
      ...(provider ? { id: provider.id, name: provider.name } : {}),
    })
    setOpen(true)
    if (!provider) return
    const result = await detailAction.run((signal) =>
      modelApi.provider(provider.id, signal)
    )
    if (!result) return
    if ("error" in result) {
      setDetailError(result.error)
      toast.error(result.error)
      return
    }
    setSavedRecord(result.data)
    setProviderDraft(fromRecord(result.data))
  }
  const close = () => {
    if (deleteAction.pending) return
    detailAction.cancel()
    formAction.cancel()
    setProviderDraft((current) => ({ ...current, apiKey: "" }))
    setOpen(false)
  }
  const providerReady = Boolean(
    providerDraft.name.trim() &&
    validUrl(providerDraft.baseUrl) &&
    (providerDraft.authType === "none" ||
      providerDraft.apiKey ||
      providerDraft.credentialConfigured) &&
    !/\s/.test(providerDraft.apiKey)
  )
  const selectPreset = (presetId: ProviderPresetId) => {
    const preset = PROVIDER_PRESETS.find((entry) => entry.id === presetId)
    if (!preset) return
    formAction.cancel()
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
    if (field !== "name" && field !== "enabled") formAction.cancel()
    setProviderDraft((current) => ({
      ...current,
      [field]: value,
      ...(field === "apiKey" && value ? { authType: "api_key" as const } : {}),
    }))
  }
  const testCurrent = async () => {
    if (!providerReady) return
    const config: Config = {
      ...savedRecord?.config,
      baseUrl: providerDraft.baseUrl.trim(),
      defaultProtocol: providerDraft.protocol,
      authType: providerDraft.authType,
      ...(!savedRecord ? { timeoutMs: 60000 } : {}),
    }
    const credential: Credential =
      providerDraft.authType === "none"
        ? { operation: "clear" }
        : providerDraft.apiKey
          ? { operation: "replace", apiKey: providerDraft.apiKey }
          : { operation: "keep" }
    const result = await formAction.run((signal) =>
      modelApi.testProvider(config, credential, savedRecord, signal)
    )
    if (!result) return
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    const check = result.data.checks.find(
      (check) => check.name === "connection"
    )
    if (check?.status === "passed") toast.success("连接成功")
    else toast.error(check?.message || "连接测试未通过")
    if (savedRecord) state.providerList.reload()
  }
  const reloadForDeletion = async () => {
    if (!savedRecord || deleteAction.pending) return
    setDeleteError("")
    const result = await detailAction.run((signal) =>
      modelApi.provider(savedRecord.id, signal)
    )
    if (!result) return
    if ("error" in result) {
      setDeleteError(result.error)
      toast.error(result.error)
      return
    }
    setSavedRecord(result.data)
    setProviderDraft(fromRecord(result.data))
    state.providerList.reload()
    state.modelList.reload()
    state.preferences.reload()
  }
  const remove = async () => {
    if (!savedRecord || deleteAction.pending || detailAction.pending)
      return false
    setDeleteError("")
    const result = await deleteAction.run((signal) =>
      modelApi.remove("provider", savedRecord, signal)
    )
    if (!result) return false
    if ("error" in result) {
      setDeleteError(result.error)
      toast.error(result.error)
      return false
    }
    formAction.cancel()
    setProviderDraft((current) => ({ ...current, apiKey: "" }))
    setOpen(false)
    state.providerList.reload()
    state.modelList.reload()
    state.preferences.reload()
    return true
  }
  return {
    open,
    openProvider,
    close,
    providerDraft,
    savedRecord,
    providerReady,
    selectPreset,
    updateProvider,
    testCurrent,
    detailAction,
    detailError,
    formAction,
    deleteAction,
    deleteError,
    clearDeleteError: () => setDeleteError(""),
    reloadForDeletion,
    remove,
  }
}
