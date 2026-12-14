import { useState } from "react"
import { toast } from "sonner"
import {
  modelApi,
  type Config,
  type Credential,
  type Provider,
  type ProviderDetail,
} from "../api/model-api"
import {
  PROVIDER_PRESETS,
  type ProviderPresetId,
} from "../model/provider-presets"
import { useSettingsAction } from "../model/settings-state"
import { useCodexLogin } from "./use-codex-login"
import type { useModelServices } from "./use-model-services"

type ProviderDraft = {
  id: string
  presetId: string
  name: string
  protocol: string
  baseUrl: string
  authType: "api_key" | "none" | "codex_oauth"
  apiKey: string
  credentialConfigured: boolean
  enabled: boolean
  /** 服务商下模型的默认 token 上限，空串表示不设置。 */
  contextLimit: string
  outputLimit: string
}
const defaultPreset = PROVIDER_PRESETS[0]
/** 默认上限草稿：记录从未保存过该键时取预设值；用户清空后保存为空对象，重新打开不再回填。 */
const limitDraft = (presetId: string, saved?: unknown) => {
  const preset = PROVIDER_PRESETS.find((entry) => entry.id === presetId)
  const limits = (
    saved && typeof saved === "object"
      ? saved
      : preset && "limits" in preset
        ? preset.limits
        : undefined
  ) as Record<string, unknown> | undefined
  const text = (value: unknown) =>
    typeof value === "number" ? String(value) : ""
  return {
    contextLimit: text(limits?.context),
    outputLimit: text(limits?.output),
  }
}
const blankProvider = (): ProviderDraft => ({
  id: "",
  presetId: defaultPreset.id,
  name: defaultPreset.name,
  protocol: defaultPreset.protocol,
  baseUrl: defaultPreset.baseUrl,
  authType: "api_key",
  apiKey: "",
  credentialConfigured: false,
  enabled: true,
  ...limitDraft(defaultPreset.id),
})
const stringField = (config: Config, key: string) =>
  typeof config[key] === "string" ? config[key] : ""
const fromRecord = (record: ProviderDetail): ProviderDraft => ({
  id: record.id,
  presetId: record.presetId,
  name: record.name,
  protocol: stringField(record.config, "defaultProtocol"),
  baseUrl: stringField(record.config, "baseUrl"),
  authType:
    record.config.authType === "codex_oauth" ||
    record.config.authType === "none"
      ? record.config.authType
      : "api_key",
  apiKey: "",
  credentialConfigured: record.credentialConfigured,
  enabled: record.enabled,
  ...limitDraft(record.presetId, record.config.modelLimits),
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
  const codexLogin = useCodexLogin()
  const openProvider = async (provider?: Pick<Provider, "id" | "name">) => {
    detailAction.cancel()
    formAction.cancel()
    codexLogin.cancel()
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
    codexLogin.cancel()
    setProviderDraft((current) => ({ ...current, apiKey: "" }))
    setOpen(false)
  }
  const providerReady = Boolean(
    providerDraft.name.trim() &&
    validUrl(providerDraft.baseUrl) &&
    (providerDraft.authType === "none" ||
      (providerDraft.authType === "api_key" && providerDraft.apiKey) ||
      providerDraft.credentialConfigured) &&
    !/\s/.test(providerDraft.apiKey)
  )
  const selectPreset = (presetId: ProviderPresetId) => {
    const preset = PROVIDER_PRESETS.find((entry) => entry.id === presetId)
    if (
      !preset ||
      (savedRecord &&
        (presetId === "codex" || savedRecord.presetId === "codex"))
    )
      return
    formAction.cancel()
    codexLogin.cancel()
    setProviderDraft((current) => ({
      ...current,
      presetId,
      name: presetId === "custom" ? "我的模型服务" : preset.name,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      ...limitDraft(presetId),
      apiKey: "",
      authType:
        presetId === "codex"
          ? "codex_oauth"
          : presetId === "ollama"
            ? "none"
            : "api_key",
    }))
  }
  const connectCodex = () => {
    if (providerDraft.authType !== "codex_oauth" || !providerDraft.name.trim())
      return
    void codexLogin.start(
      {
        name: providerDraft.name.trim(),
        ...(savedRecord
          ? { id: savedRecord.id, version: savedRecord.version }
          : {}),
      },
      (record) => {
        setSavedRecord(record)
        setProviderDraft((current) => ({
          ...fromRecord(record),
          ...(savedRecord ? { name: current.name } : {}),
        }))
        state.providerList.reload()
        state.modelList.reload()
        toast.success("Codex 已连接")
      }
    )
  }
  const updateProvider = <K extends keyof ProviderDraft>(
    field: K,
    value: ProviderDraft[K]
  ) => {
    // Only connection fields invalidate a running connection test.
    if (
      !["name", "enabled", "contextLimit", "outputLimit"].includes(
        field as string
      )
    )
      formAction.cancel()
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
    codexLogin,
    connectCodex,
    deleteAction,
    deleteError,
    clearDeleteError: () => setDeleteError(""),
    reloadForDeletion,
    remove,
  }
}
