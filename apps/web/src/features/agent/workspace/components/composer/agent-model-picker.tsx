import { useMemo, useState } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ModelPicker,
  type ModelPickerEffortOption,
  type ModelPickerModel,
  type ModelPickerProvider,
} from "@/components/arc/model-picker/model-picker"
import { ProviderIcon } from "@/features/agent/settings/components/models/provider-icon"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import type { ReasoningEffort } from "../../model/agent-state"
import {
  groupModelsByProvider,
  REASONING_OPTIONS,
  snapReasoningEffort,
} from "../../model/composer-options"

const FEATURED_MODELS_KEY = "workbench.agent.featured-models"
const MAX_FEATURED_MODELS = 4

/** 读取本地记录的主菜单常用模型槽位，存储不可用时回退空列表。 */
function loadFeaturedModels(): string[] {
  try {
    const raw = localStorage.getItem(FEATURED_MODELS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === "string")
  } catch {
    return []
  }
}

/** 持久化主菜单常用模型槽位，保持切换时的位置稳定。 */
function saveFeaturedModels(ids: string[]) {
  try {
    localStorage.setItem(FEATURED_MODELS_KEY, JSON.stringify(ids))
  } catch {
    // 浏览器禁用本地存储时仅保留内存状态。
  }
}

/** 接入官方 Arc Pro ModelPicker：主菜单保持固定 4 槽位，仅从「更多模型」选入新模型时才替换槽位。 */
export function AgentModelPicker() {
  const { active, dispatch, live } = useAgentWorkspace()
  const [savedSlots, setSavedSlots] = useState<string[]>(loadFeaturedModels)
  const isLive = Boolean(active?.saved)

  const groups = useMemo(
    () => groupModelsByProvider(live.models, live.providers),
    [live.models, live.providers]
  )

  const providers: ModelPickerProvider[] = useMemo(
    () =>
      groups.map((group) => ({
        id: group.providerId,
        name: group.providerName,
        renderMark: (className) => (
          <ProviderIcon presetId={group.presetId} className={className} />
        ),
      })),
    [groups]
  )

  const models: ModelPickerModel[] = useMemo(
    () =>
      groups.flatMap((group) =>
        group.models.map((model) => ({
          id: model.id,
          name: model.name,
          providerId: group.providerId,
          renderMark: (className?: string) => (
            <ProviderIcon
              presetId={group.presetId}
              modelId={model.modelId}
              className={className}
            />
          ),
        }))
      ),
    [groups]
  )

  const modelMetaById = useMemo(
    () =>
      new Map(
        groups.flatMap((group) =>
          group.models.map((model) => [
            model.id,
            {
              presetId: group.presetId,
              modelId: model.modelId,
              name: model.name,
              reasoning: model.reasoning,
            },
          ])
        )
      ),
    [groups]
  )

  const selectedId =
    models.find((item) => item.id === active?.model)?.id ?? models[0]?.id ?? ""

  const selectedMeta = modelMetaById.get(selectedId)
  const reasoningProfile = selectedMeta?.reasoning

  const effortOptions: ModelPickerEffortOption<ReasoningEffort>[] | undefined =
    useMemo(() => {
      if (!reasoningProfile) return undefined
      return reasoningProfile.levels.flatMap((level) => {
        const option = REASONING_OPTIONS.find((item) => item.value === level)
        if (!option) return []
        return [
          {
            value: option.value,
            label: option.label,
            shortLabel: option.shortLabel,
            description: option.description,
            isDefault: option.value === reasoningProfile.defaultLevel,
          },
        ]
      })
    }, [reasoningProfile])

  const effectiveReasoning = snapReasoningEffort(
    reasoningProfile,
    active?.reasoningEffort
  )

  const featuredIds = useMemo(() => {
    const validIds = new Set(models.map((model) => model.id))
    const picked: string[] = []
    const pushIfValid = (id: string | undefined) => {
      if (
        !id ||
        !validIds.has(id) ||
        picked.includes(id) ||
        picked.length >= MAX_FEATURED_MODELS
      )
        return
      picked.push(id)
    }

    // 1. 优先沿用已记录的稳定槽位，不因在主菜单内切换而跳动位置
    for (const id of savedSlots) pushIfValid(id)
    // 2. 不足 4 个时，每个供应商各取第 1 个兜底
    for (const group of groups) pushIfValid(group.models[0]?.id)
    // 3. 仍不足 4 个时按列表顺序补齐
    for (const model of models) pushIfValid(model.id)

    // 4. 若当前选中项不在槽位中（例如初始加载了一个外部会话模型），替换末位展示
    if (
      selectedId &&
      validIds.has(selectedId) &&
      !picked.includes(selectedId)
    ) {
      if (picked.length < MAX_FEATURED_MODELS) picked.push(selectedId)
      else picked[MAX_FEATURED_MODELS - 1] = selectedId
    }

    return picked
  }, [groups, models, savedSlots, selectedId])

  if (!active) return null
  if (isLive && live.modelsLoading) {
    return (
      <Skeleton className="h-8 w-36 rounded-full motion-reduce:animate-none" />
    )
  }

  if (!selectedId) return null

  const handleSelectModel = (nextId: string) => {
    // 已经在主菜单 4 个槽位内：保持原位置不动，只移动对勾
    if (!featuredIds.includes(nextId)) {
      const nextSlots = [
        nextId,
        ...featuredIds.filter((id) => id !== nextId),
      ].slice(0, MAX_FEATURED_MODELS)
      setSavedSlots(nextSlots)
      saveFeaturedModels(nextSlots)
    }
    dispatch({ type: "model", id: active.id, value: nextId })

    // 切换模型时若新模型支持推理但当前档位不在其允许范围内，自动收敛到最近档位
    const nextProfile = modelMetaById.get(nextId)?.reasoning
    const snapped = snapReasoningEffort(nextProfile, active.reasoningEffort)
    if (snapped && snapped !== active.reasoningEffort) {
      dispatch({ type: "reasoning", id: active.id, value: snapped })
    }
  }

  return (
    <ModelPicker<ReasoningEffort>
      models={models}
      providers={providers}
      featuredIds={featuredIds}
      value={selectedId}
      onValueChange={handleSelectModel}
      effort={effectiveReasoning}
      effortOptions={effortOptions}
      onEffortChange={
        effortOptions
          ? (value) => dispatch({ type: "reasoning", id: active.id, value })
          : undefined
      }
    />
  )
}
