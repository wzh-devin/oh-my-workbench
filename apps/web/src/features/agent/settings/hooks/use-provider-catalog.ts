import { useEffect, useMemo, useState } from "react"
import { useCodexLogin } from "./use-codex-login"
import type { PROVIDER_PRESETS } from "../model/provider-presets"
import { toast } from "sonner"
import {
  modelApi,
  type CatalogModel,
  type Model,
  type ModelDetail,
  type ProviderDetail,
  type WorkspaceModelInput,
  type WorkspaceProviderInput,
} from "../api/model-api"
import { useSettingsAction } from "../model/settings-state"
import type { ServiceEntry, useModelServices } from "./use-model-services"

export type CatalogRow = CatalogModel & { saved?: Model }

const modelLimitMessage = "已达到 50 个模型上限，请在「更多操作」中移除停用记录"

/** 合并官方预设、远程目录和本地记录。远端未返回的已保存模型仍可停用。 */
function catalogRows(
  service: ServiceEntry,
  remote: CatalogModel[],
  official: boolean,
  drafts: Map<string, CatalogModel>
) {
  const entries = new Map<string, CatalogRow>()
  const { preset } = service
  // 兼容代理使用相同协议，但目录和能力可能与官方地址完全不同。
  if (preset && "models" in preset && official) {
    for (const model of preset.models) entries.set(model.modelId, model)
  }
  for (const model of remote) {
    const preset = entries.get(model.modelId)
    entries.set(model.modelId, {
      ...model,
      name: model.name === model.modelId && preset ? preset.name : model.name,
      config: {
        ...model.config,
        capabilities: {
          ...preset?.config.capabilities,
          ...model.config.capabilities,
        },
      },
    })
  }
  for (const draft of drafts.values()) entries.set(draft.modelId, draft)
  for (const saved of service.models) {
    const item = entries.get(saved.modelId)
    entries.set(saved.modelId, {
      saved,
      modelId: saved.modelId,
      name: saved.name === saved.modelId && item ? item.name : saved.name,
      config: {
        ...item?.config,
        capabilities: { ...item?.config.capabilities, ...saved.capabilities },
      },
    })
  }
  return Array.from(entries.values())
}

/** 只向官方公开目录发匿名请求，绝不携带已有连接的密钥、代理或自定义请求头。 */
function publicCatalogInput(
  preset: Extract<(typeof PROVIDER_PRESETS)[number], { id: "openrouter" }>
): WorkspaceProviderInput {
  return {
    presetId: preset.id,
    name: preset.name,
    enabled: true,
    credential: { operation: "keep" },
    config: {
      baseUrl: preset.baseUrl,
      defaultProtocol: preset.protocol,
      authType: "none",
      timeoutMs: 60000,
    },
  }
}

/** 只引用已保存版本，自动读取目录和编辑单个模型时不带上界面里的连接草稿。 */
function savedProviderInput(record: ProviderDetail): WorkspaceProviderInput {
  return {
    id: record.id,
    version: record.version,
    name: record.name,
    presetId: record.presetId,
    enabled: record.enabled,
    config: {},
    credential: { operation: "keep" },
  }
}

/** 同一份连接草稿用于获取目录、检查连接和启用模型。只在用户确认时保存密钥。 */
export function useProviderCatalog(
  service: ServiceEntry,
  state: ReturnType<typeof useModelServices>
) {
  const { preset, record, presetId } = service
  const initialUrl =
    typeof record?.config.baseUrl === "string"
      ? record.config.baseUrl
      : (preset?.baseUrl ?? "")
  const [address, setAddress] = useState(
    initialUrl === preset?.baseUrl ? "" : initialUrl
  )
  const [name, setName] = useState(
    record?.name ?? (presetId === "custom" ? "" : service.name)
  )
  const [protocol, setProtocol] = useState<string>(
    typeof record?.config.defaultProtocol === "string"
      ? record.config.defaultProtocol
      : (preset?.protocol ?? "")
  )
  const [apiKey, setKey] = useState("")
  const [drafts, setDrafts] = useState(new Map<string, CatalogModel>())
  const [draftCatalog, setDraftCatalog] = useState<CatalogModel[]>()
  const [catalogError, setCatalogError] = useState("")
  const [saveError, setSaveError] = useState("")
  const [target, setTarget] = useState<{ id: string; enabled: boolean }>()
  const [checkResult, setCheckResult] = useState<{
    passed: boolean
    message: string
  }>()
  const catalog = useSettingsAction()
  const check = useSettingsAction()
  const login = useCodexLogin()
  const { saveAction, providerList, modelList } = state
  const baseUrl = address.trim() || preset?.baseUrl || ""
  const changed = baseUrl !== initialUrl
  const official = preset && baseUrl === preset.baseUrl
  const publicPreset =
    official && preset.id === "openrouter" ? preset : undefined
  const key = apiKey.trim()
  const auth =
    record?.config.authType ??
    (presetId === "codex"
      ? "codex_oauth"
      : presetId === "ollama"
        ? "none"
        : "api_key")
  const provider: WorkspaceProviderInput = {
    ...(record && { id: record.id, version: record.version }),
    name: name.trim(),
    presetId,
    enabled: true,
    config: record
      ? changed
        ? { baseUrl }
        : {}
      : {
          baseUrl,
          defaultProtocol: protocol,
          authType: auth,
          timeoutMs: 60000,
          ...(official && "limits" in preset
            ? { modelLimits: preset.limits }
            : {}),
        },
    credential: key
      ? { operation: "replace", apiKey: key }
      : { operation: "keep" },
  }
  // 修改地址时必须重新输入密钥，避免把存量凭据发送到另一个站点。
  const ready =
    auth === "none" || !!key || (!changed && record?.credentialConfigured)
  const { catalogs, rememberCatalog } = state
  // 自动读取始终使用已保存的连接，绝不把正在输入的密钥或地址发给服务商。
  const saved = record && ready && !changed && !key ? record : undefined
  const preview = useMemo(() => {
    if (saved)
      return {
        key: saved.id + ":" + saved.configRevision,
        input: savedProviderInput(saved),
      }
    if (publicPreset)
      return { key: publicPreset.id, input: publicCatalogInput(publicPreset) }
  }, [saved, publicPreset])
  const remote =
    draftCatalog ?? (preview ? catalogs.get(preview.key) : undefined)
  const [previewError, setPreviewError] = useState("")
  const previewing = !!preview && !remote && !previewError
  useEffect(() => {
    if (!previewing || !preview) return
    const controller = new AbortController()
    const { signal } = controller
    void modelApi
      .workspaceCatalog(preview.input, signal)
      .then((items) => {
        if (!signal.aborted) rememberCatalog(preview.key, items)
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setPreviewError(
            error instanceof Error ? error.message : "获取模型列表失败"
          )
      })
    return () => controller.abort()
  }, [preview, previewing, rememberCatalog])
  // 首次读取时本地记录只提供开关状态，不能提前作为完整目录展示。
  const rows = previewing
    ? []
    : catalogRows(service, remote ?? [], !!official, drafts)
  /** 连接变化后使旧账号的目录、连接检查和失败重试失效。 */
  function resetFeedback(resetDrafts = false) {
    if (resetDrafts) setDrafts(new Map())
    setDraftCatalog(undefined)
    setPreviewError("")
    setCatalogError("")
    setSaveError("")
    setCheckResult(undefined)
  }
  /** 显式刷新用当前账户。没有密钥时，OpenRouter 仍可浏览公开模型。 */
  async function refresh() {
    setCatalogError("")
    setSaveError("")
    const input =
      publicPreset && !ready ? publicCatalogInput(publicPreset) : provider
    const result = await catalog.run((signal) =>
      modelApi.workspaceCatalog(input, signal, true)
    )
    if (!result) return
    if ("error" in result) setCatalogError(result.error)
    else {
      if (!result.data.length) {
        toast.info("服务商未返回模型")
        return
      }
      if (preview && (saved || !ready))
        rememberCatalog(preview.key, result.data)
      else setDraftCatalog(result.data)
      setPreviewError("")
    }
  }
  /** 仅检查连接，模型可用性在启用时由服务端验证。 */
  async function testConnection() {
    setCheckResult(undefined)
    const result = await check.run((signal) =>
      modelApi.testProvider(
        { ...record?.config, ...provider.config },
        provider.credential,
        record,
        signal
      )
    )
    if (!result) return
    if ("error" in result) {
      setCheckResult({ passed: false, message: result.error })
      return
    }
    const item = result.data.checks.find((item) => item.name === "connection")
    const passed = item?.status === "passed"
    setCheckResult({
      passed,
      message: passed ? "连接成功" : item?.message || "连接失败",
    })
  }
  /** 设备授权完成后切换到服务端返回的连接，避免继续操作未保存的预设。 */
  function connectCodex() {
    void login.start(
      {
        name: service.name,
        ...(record && { id: record.id, version: record.version }),
      },
      (saved) => {
        providerList.merge([saved])
        state.selectProvider(saved.id, true)
        resetFeedback()
        toast.success("Codex 已连接")
      }
    )
  }
  // 未配置连接时允许先编辑，再随首次启用一起保存。草稿仅属于当前地址和协议。
  const draftOnly = !record || changed || !!key
  /** 编辑只提交目标模型，服务商始终使用已保存的凭据和地址，不提交页面上的连接草稿。 */
  async function editModel(model: CatalogModel, original?: ModelDetail) {
    setSaveError("")
    setTarget(undefined)
    if (!original && draftOnly) {
      setDrafts((current) => new Map(current).set(model.modelId, model))
      return ""
    }
    if (!record) return "服务商配置已变化，请重新加载"
    if (!original && service.models.length >= 50) return modelLimitMessage
    const input: WorkspaceModelInput = {
      ...model,
      ...(original && { id: original.id, version: original.version }),
      enabled: original?.enabled ?? false,
      checks: ["generation"],
    }
    const result = await saveAction.run((signal) =>
      modelApi.saveWorkspace(savedProviderInput(record), [input], [], signal)
    )
    if (!result) return "保存已取消"
    if ("error" in result) return result.error
    providerList.merge([result.data.provider])
    modelList.merge(result.data.models)
    toast.success("模型设置已保存")
    return ""
  }
  /** 启用时验证当前模型，更换密钥时一并复验其他已启用模型。停用保留原记录。 */
  async function save(row?: CatalogRow, enabled = true) {
    const inputs: WorkspaceModelInput[] = []
    if (row && !row.saved && service.models.length >= 50) {
      setTarget(undefined)
      setSaveError(modelLimitMessage)
      return
    }
    // 停用只改该模型，不能顺带替换正在输入的密钥或触发付费重测。
    const inputProvider: WorkspaceProviderInput = enabled
      ? provider
      : { ...provider, config: {}, credential: { operation: "keep" } }
    const recheckEnabled =
      (enabled && changed) ||
      inputProvider.credential.operation === "replace" ||
      service.record?.enabled === false
    for (const saved of service.models) {
      const selected = saved.id === row?.saved?.id
      if (!selected && !(recheckEnabled && saved.enabled)) continue
      inputs.push({
        id: saved.id,
        version: saved.version,
        name: saved.name,
        modelId: saved.modelId,
        enabled: selected ? enabled : saved.enabled,
        checks: ["generation"],
        verify: selected ? enabled : !service.record?.enabled,
      })
    }
    if (row && !row.saved) {
      const { modelId, name, config } = row
      inputs.push({ modelId, name, enabled, config, checks: ["generation"] })
    }
    setTarget({ id: row?.modelId ?? "", enabled })
    setSaveError("")
    const result = await saveAction.run((signal) =>
      modelApi.saveWorkspace(inputProvider, inputs, [], signal)
    )
    if (!result) return
    if ("error" in result) {
      setSaveError(result.error)
      return
    }
    const { provider: record, models } = result.data
    providerList.merge([record])
    modelList.merge(models)
    if (row && drafts.has(row.modelId)) {
      const remaining = new Map(drafts)
      remaining.delete(row.modelId)
      setDrafts(remaining)
    }
    if (enabled) {
      if (draftCatalog)
        rememberCatalog(record.id + ":" + record.configRevision, draftCatalog)
      setDraftCatalog(undefined)
      setKey("")
      setAddress(baseUrl === preset?.baseUrl ? "" : baseUrl)
    }
    state.selectProvider(record.id, true)
    if (!row)
      toast.success(
        service.record?.enabled === false ? "服务商已启用" : "连接已保存"
      )
  }
  return {
    rows,
    editModel,
    draftOnly,
    auth,
    apiKey,
    setKey,
    ready,
    refresh,
    resetFeedback,
    name,
    setName,
    address,
    setAddress,
    protocol,
    setProtocol,
    baseUrl,
    changed,
    login,
    connectCodex,
    testConnection,
    checking: check.pending,
    checkResult,
    canBrowse: !!publicPreset,
    catalogError: catalogError || previewError,
    loading: catalog.pending,
    previewing,
    save,
    saveError,
    target,
    saving: saveAction.pending,
  }
}
