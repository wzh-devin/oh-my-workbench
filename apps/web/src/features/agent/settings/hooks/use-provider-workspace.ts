import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import {
  modelApi,
  type CatalogModel,
  type ModelDetail,
  type WorkspaceModelInput,
  type WorkspaceProviderInput,
} from "../api/model-api"
import { presetModels } from "../model/preset-models"
import { useSettingsAction } from "../model/settings-state"
import type { ProviderPresetId } from "../model/provider-presets"
import type { useProviderEditor } from "./use-provider-editor"
import type { useModelServices } from "./use-model-services"

type Check = { name: string; status: string; message?: string }
export type WorkspaceModel = {
  key: string
  input: WorkspaceModelInput
  original?: ModelDetail
  testedFor?: string
  results: Check[]
  error: string
}
type Editor = ReturnType<typeof useProviderEditor>
type State = ReturnType<typeof useModelServices>

/** 一个连接与其模型共用草稿；选择与展开只改本地，统一保存由后端事务提交。 */
export function useProviderWorkspace(state: State, editor: Editor) {
  const initialModels = editor.providerDraft.id
    ? []
    : presetModels(editor.providerDraft.presetId)
  const sequence = useRef(initialModels.length)
  const [rows, setRows] = useState<WorkspaceModel[]>(() =>
    initialModels.map((model, index) => ({
      key: `draft:${index + 1}`,
      input: {
        modelId: model.modelId,
        name: model.name || model.modelId,
        enabled: true,
        config: model.config,
        checks: ["generation"],
      },
      results: [],
      error: "",
    }))
  )
  const [removedRows, setRemovedRows] = useState<WorkspaceModel[]>([])
  const [expanded, setExpanded] = useState<string[]>([])
  const [loadedFor, setLoadedFor] = useState("")
  const [loadError, setLoadError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [activeTest, setActiveTest] = useState("")
  const saveAction = useSettingsAction()
  const testAction = useSettingsAction()
  const original =
    editor.savedRecord && "presetId" in editor.savedRecord
      ? editor.savedRecord
      : undefined
  const draft = editor.providerDraft
  const connection = {
    baseUrl: draft.baseUrl.trim(),
    defaultProtocol: draft.protocol,
    authType: draft.authType,
    ...(!original ? { timeoutMs: 60000 } : {}),
  }
  // An empty field saves null, which the backend's JSON merge removes, leaving an empty object that marks "cleared".
  const [contextLimit, outputLimit] = [
    draft.contextLimit,
    draft.outputLimit,
  ].map((value) => (value.trim() ? Number(value) : null))
  const provider: WorkspaceProviderInput = {
    ...(original ? { id: original.id, version: original.version } : {}),
    presetId: draft.presetId,
    name: draft.name.trim(),
    enabled: draft.enabled,
    config: {
      ...connection,
      modelLimits: { context: contextLimit, output: outputLimit },
    },
    credential:
      draft.authType === "none"
        ? { operation: "clear" }
        : draft.apiKey
          ? { operation: "replace", apiKey: draft.apiKey }
          : { operation: "keep" },
  }
  const savedId = original?.id ?? ""
  const { cancel } = testAction
  // Default limits are inherited only at chat time, so editing them must not invalidate model tests.
  const providerFingerprint = JSON.stringify([
    provider.id,
    provider.version,
    connection,
    provider.credential,
  ])
  useEffect(() => cancel, [cancel, providerFingerprint])
  useEffect(() => {
    if (!savedId) return
    const controller = new AbortController()
    void modelApi
      .models(controller.signal)
      .then((models) =>
        Promise.all(
          models
            .filter((model) => model.providerId === savedId)
            .map((model) => modelApi.model(model.id, controller.signal))
        )
      )
      .then((models) => {
        if (controller.signal.aborted) return
        setRows(
          models.map((model) => {
            const savedChecks = Object.entries(model.validation.checks ?? {})
              .filter(([, entry]) => entry.status === "passed")
              .map(([name]) => name)
            const initialChecks = [
              "generation",
              ...savedChecks.filter((name) => name !== "generation"),
            ]
            const initialResults = Object.entries(model.validation.checks ?? {}).map(
              ([name, entry]) => ({
                name,
                status: entry.status,
                testedAt: entry.testedAt,
                errorCode: entry.errorCode,
                message: entry.message,
              })
            )
            return {
              key: `saved:${model.id}`,
              input: {
                id: model.id,
                version: model.version,
                modelId: model.modelId,
                name: model.name,
                enabled: model.enabled,
                config: model.config,
                checks: initialChecks,
              },
              original: model,
              results: initialResults,
              error: "",
            }
          })
        )
        setLoadedFor(savedId)
        setLoadError("")
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const message =
            error instanceof Error ? error.message : "读取模型失败"
          setLoadError(message)
          toast.error(message)
        }
      })
    return () => controller.abort()
  }, [savedId, attempt])
  const loading = Boolean(savedId && savedId !== loadedFor)
  const fingerprint = (row: WorkspaceModel) =>
    JSON.stringify([
      providerFingerprint,
      row.input.modelId,
      row.input.config ?? row.original?.config,
    ])
  const makeRow = (model: CatalogModel): WorkspaceModel => ({
    key: `draft:${++sequence.current}`,
    input: {
      modelId: model.modelId,
      name: model.name || model.modelId,
      enabled: true,
      config: model.config,
      checks: ["generation"],
    },
    results: [],
    error: "",
  })
  const selectPreset = (preset: ProviderPresetId) => {
    editor.selectPreset(preset)
    if (!original) {
      setRows(presetModels(preset).map(makeRow))
      setRemovedRows([])
      setExpanded([])
    }
  }
  const update = (key: string, patch: Partial<WorkspaceModelInput>) => {
    if (saveAction.pending) return
    testAction.cancel()
    setRows((current) =>
      current.map((row) =>
        row.key === key
          ? { ...row, input: { ...row.input, ...patch }, error: "" }
          : row
      )
    )
  }
  // 目录只调整返回的模型；保留手动模型及原行配置，重新勾选可撤销草稿移除。
  const applyCatalogSelection = (
    catalog: CatalogModel[],
    selected: string[]
  ) => {
    if (saveAction.pending) return false
    const catalogIds = new Set(catalog.map((model) => model.modelId))
    const selectedIds = new Set(selected)
    const kept = rows.filter(
      (row) =>
        !catalogIds.has(row.input.modelId) || selectedIds.has(row.input.modelId)
    )
    const keptIds = new Set(kept.map((row) => row.input.modelId))
    const restoredKeys = new Set<string>()
    const additions = catalog
      .filter(
        (model) => selectedIds.has(model.modelId) && !keptIds.has(model.modelId)
      )
      .map((model) => {
        const previous = removedRows.find(
          (row) => row.input.modelId === model.modelId
        )
        if (!previous) return makeRow(model)
        restoredKeys.add(previous.key)
        return previous
      })
    const next = [...kept, ...additions]
    if (next.length > 50) {
      toast.warning("每个服务商最多配置 50 个模型")
      return false
    }
    const nextKeys = new Set(next.map((row) => row.key))
    testAction.cancel()
    setRemovedRows((current) => [
      ...current.filter((row) => !restoredKeys.has(row.key)),
      ...rows.filter((row) => !nextKeys.has(row.key)),
    ])
    setRows(next)
    setExpanded((current) => current.filter((key) => nextKeys.has(key)))
    return true
  }
  const addManual = () => {
    const row = makeRow({ modelId: "", name: "", config: {} })
    setRows((current) => [...current, row])
    setExpanded([row.key])
  }
  const remove = (row: WorkspaceModel) => {
    testAction.cancel()
    setRemovedRows((current) => [...current, row])
    setRows((current) => current.filter((item) => item.key !== row.key))
    setExpanded((current) => current.filter((key) => key !== row.key))
  }
  const test = async (row: WorkspaceModel) => {
    if (!editor.providerReady || testAction.pending || saveAction.pending)
      return
    setActiveTest(row.key)
    const testedFor = fingerprint(row)
    setRows((current) =>
      current.map((item) =>
        item.key === row.key ? { ...item, results: [], error: "" } : item
      )
    )
    const result = await testAction.run((signal) =>
      modelApi.testWorkspaceModel(provider, row.input, signal)
    )
    if (!result) return
    if ("error" in result) toast.error(result.error)
    else {
      const failures = new Set(
        result.data.checks
          .filter((check) => check.status === "failed")
          .map((check) => check.message || "模型测试未通过")
      )
      if (failures.size) toast.error([...failures].join("；"))
      else toast.success("模型测试通过")
    }
    setRows((current) =>
      current.map((item) =>
        item.key === row.key
          ? {
              ...item,
              testedFor,
              input: { ...item.input, verify: true },
              results: "error" in result ? [] : result.data.checks,
              error: "error" in result ? result.error : "",
            }
          : item
      )
    )
  }
  const removed = removedRows.flatMap((row) =>
    row.original ? [{ id: row.original.id, version: row.original.version }] : []
  )
  /** Revalidate previously checked models against the newly authorized account. */
  const requiresAccountValidation = (row: WorkspaceModel) =>
    draft.authType === "codex_oauth" &&
    row.input.enabled &&
    typeof row.original?.validation.providerRevision === "number" &&
    row.original.validation.providerRevision !== original?.configRevision
  const save = async () => {
    if (
      !editor.providerReady ||
      saveAction.pending ||
      testAction.pending ||
      editor.codexLogin.pending ||
      loading ||
      loadError
    )
      return
    const result = await saveAction.run((signal) =>
      modelApi.saveWorkspace(
        provider,
        rows.map((row) =>
          requiresAccountValidation(row)
            ? { ...row.input, verify: true }
            : row.input
        ),
        removed,
        signal
      )
    )
    if (!result) return
    if ("error" in result) {
      toast.error(result.error)
      const failedRow = rows.find(
        (row) =>
          row.input.modelId && result.error.includes(`「${row.input.modelId}」`)
      )
      if (failedRow) setExpanded([failedRow.key])
      return
    }
    state.providerList.reload()
    state.modelList.reload()
    state.preferences.reload()
    editor.close()
    toast.success("已保存")
  }
  const connectionChanged = Boolean(
    original &&
    JSON.stringify([
      draft.baseUrl.trim(),
      draft.protocol,
      draft.authType,
      draft.apiKey,
    ]) !==
      JSON.stringify([
        original.config.baseUrl,
        original.config.defaultProtocol,
        original.config.authType,
        "",
      ])
  )
  const needsValidation =
    rows.some(
      (row) =>
        !row.original ||
        row.input.verify ||
        requiresAccountValidation(row) ||
        row.input.modelId !== row.original.modelId
    ) || connectionChanged
  const validLimit = (limit: unknown) =>
    limit == null || (Number.isSafeInteger(limit) && Number(limit) > 0)
  const valid =
    editor.providerReady &&
    validLimit(contextLimit) &&
    validLimit(outputLimit) &&
    !(contextLimit && outputLimit && outputLimit > contextLimit) &&
    rows.length <= 50 &&
    rows.every(
      (row) =>
        row.input.modelId.trim() &&
        !/\s/.test(row.input.modelId) &&
        row.input.name.trim() &&
        // The backend accepts only positive integer token limits; null clears one.
        Object.values(
          (row.input.config?.limits ?? {}) as Record<string, unknown>
        ).every(validLimit)
    ) &&
    new Set(rows.map((row) => row.input.modelId)).size === rows.length
  return {
    rows,
    removed,
    expanded,
    setExpanded,
    provider,
    selectPreset,
    update,
    applyCatalogSelection,
    addManual,
    remove,
    test,
    save,
    requiresAccountValidation,
    saveAction,
    testAction,
    activeTest,
    fingerprint,
    loading,
    loadError,
    reload: () => setAttempt((value) => value + 1),
    needsValidation,
    connectionChanged,
    valid,
  }
}
