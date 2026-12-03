import {
  BrainIcon,
  CircleOffIcon,
  FolderOpenIcon,
  GaugeIcon,
  ListTodoIcon,
  MailIcon,
  NotebookPenIcon,
  PackageIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  ShieldQuestionIcon,
  SparklesIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react"
import { PROVIDER_PRESETS } from "@/features/agent/settings/model/provider-presets"
import {
  REASONING_EFFORTS,
  type ApprovalMode,
  type ReasoningEffort,
} from "./agent-state"
import type { ChatModel, ChatProvider } from "../api/chat-api"

export type ReasoningProfile = {
  levels: ReasoningEffort[]
  defaultLevel: ReasoningEffort
}

/** 根据供应商与模型标识推断支持的推理强度档位；不支持思考的模型返回 undefined。 */
export function resolveModelReasoningProfile(
  presetId: string,
  modelId: string,
  name = ""
): ReasoningProfile | undefined {
  const token = `${modelId} ${name}`.toLocaleLowerCase()

  if (presetId === "openai") {
    if (/\bo[134](-|\b)/.test(token) || /\bgpt-5\b/.test(token)) {
      return { levels: ["low", "medium", "high"], defaultLevel: "medium" }
    }
    return undefined
  }

  if (presetId === "anthropic") {
    if (
      token.includes("claude-3-7") ||
      token.includes("claude-3.7") ||
      token.includes("claude-4") ||
      token.includes("sonnet-4") ||
      token.includes("opus-4") ||
      token.includes("haiku-4")
    ) {
      return {
        levels: ["off", "low", "medium", "high"],
        defaultLevel: "medium",
      }
    }
    return undefined
  }

  if (presetId === "deepseek") {
    if (token.includes("r1") || token.includes("reasoner")) {
      return { levels: ["low", "medium", "high"], defaultLevel: "medium" }
    }
    if (token.includes("v4") || token.includes("v3.2") || token.includes("pro")) {
      return {
        levels: ["off", "low", "medium", "high"],
        defaultLevel: "medium",
      }
    }
    return undefined
  }

  if (presetId === "gemini") {
    if (token.includes("2.5-pro") || token.includes("3-pro")) {
      return { levels: ["low", "medium", "high"], defaultLevel: "medium" }
    }
    if (token.includes("2.5-flash") || token.includes("thinking")) {
      return {
        levels: ["off", "low", "medium", "high"],
        defaultLevel: "low",
      }
    }
    return undefined
  }

  if (presetId === "ollama") {
    if (
      token.includes("qwen3") ||
      token.includes("deepseek-r1") ||
      token.includes("qwq")
    ) {
      return { levels: ["off", "medium", "high"], defaultLevel: "medium" }
    }
    return undefined
  }

  if (presetId === "openrouter") {
    if (
      token.includes("auto") ||
      token.includes("qwen3") ||
      token.includes("claude") ||
      token.includes("o3") ||
      token.includes("o4") ||
      token.includes("r1")
    ) {
      return {
        levels: ["off", "low", "medium", "high"],
        defaultLevel: "medium",
      }
    }
    return undefined
  }

  // 自定义兼容供应商保守按模型名识别推理能力
  if (
    /\bo[134](-|\b)/.test(token) ||
    token.includes("reasoner") ||
    token.includes("thinking") ||
    token.includes("r1")
  ) {
    return { levels: ["low", "medium", "high"], defaultLevel: "medium" }
  }
  return undefined
}

/** 将请求档位收敛到目标模型支持的最近档位，避免切换模型后出现无效档位。 */
export function snapReasoningEffort(
  profile: ReasoningProfile | undefined,
  requested: ReasoningEffort | undefined
): ReasoningEffort | undefined {
  if (!profile) return undefined
  if (!requested) return profile.defaultLevel
  if (profile.levels.includes(requested)) return requested
  const rank = REASONING_EFFORTS.indexOf(requested)
  return profile.levels.reduce(
    (best, level) =>
      Math.abs(REASONING_EFFORTS.indexOf(level) - rank) <
      Math.abs(REASONING_EFFORTS.indexOf(best) - rank)
        ? level
        : best,
    profile.levels[0]
  )
}

export type ReasoningOption = {
  value: ReasoningEffort
  label: string
  shortLabel: string
  description: string
  icon: LucideIcon
}

/** 推理强度档位配置，使用不同图标区分思考深度。 */
export const REASONING_OPTIONS: ReasoningOption[] = [
  {
    value: "off",
    label: "关闭推理",
    shortLabel: "关闭",
    description: "直接作答，响应最快",
    icon: CircleOffIcon,
  },
  {
    value: "low",
    label: "低强度",
    shortLabel: "低",
    description: "轻量思考，适合简单问答",
    icon: ZapIcon,
  },
  {
    value: "medium",
    label: "中强度",
    shortLabel: "中",
    description: "均衡速度与推理深度",
    icon: GaugeIcon,
  },
  {
    value: "high",
    label: "高强度",
    shortLabel: "高",
    description: "深度推理，适合复杂任务",
    icon: BrainIcon,
  },
]

export type ApprovalOption = {
  value: ApprovalMode
  label: string
  description: string
  icon: LucideIcon
}

/** 审批权限模式配置：请求批准、帮我审批、完全访问。 */
export const APPROVAL_OPTIONS: ApprovalOption[] = [
  {
    value: "ask",
    label: "请求批准",
    description: "关键操作前先向我确认",
    icon: ShieldQuestionIcon,
  },
  {
    value: "auto",
    label: "帮我审批",
    description: "常规自动放行，高风险再确认",
    icon: ShieldCheckIcon,
  },
  {
    value: "full",
    label: "完全访问",
    description: "无需确认，直接执行全部操作",
    icon: ShieldOffIcon,
  },
]

export type WorkspaceOption = {
  id: string
  name: string
  path: string
  version?: number
  icon: LucideIcon
}

/** 默认工作区列表，后续接入后端工作区管理接口后由接口返回替换。 */
export const WORKSPACE_OPTIONS: WorkspaceOption[] = [
  {
    id: "default",
    name: "当前工作区",
    path: "默认个人工作台",
    icon: FolderOpenIcon,
  },
]

/** 工作台可被 @ 引用的页面图标映射。 */
export const AGENT_PAGE_ICONS: Record<string, LucideIcon> = {
  "/todos": ListTodoIcon,
  "/mail": MailIcon,
  "/assets": PackageIcon,
  "/notes": NotebookPenIcon,
}

export type ProviderModelGroup = {
  providerId: string
  providerName: string
  presetId: string
  models: {
    id: string
    name: string
    modelId: string
  }[]
}

/** 在缺少供应商列表时，根据模型标识保守推断对应供应商预设以展示图标。 */
export function inferProviderPreset(modelId: string, name: string): {
  presetId: string
  providerName: string
} {
  const token = `${modelId} ${name}`.toLocaleLowerCase()
  if (token.includes("deepseek"))
    return { presetId: "deepseek", providerName: "DeepSeek" }
  if (
    token.includes("gpt") ||
    token.includes("openai") ||
    /\bo[134](-|\b)/.test(token)
  )
    return { presetId: "openai", providerName: "OpenAI" }
  if (token.includes("claude") || token.includes("anthropic"))
    return { presetId: "anthropic", providerName: "Anthropic" }
  if (token.includes("gemini"))
    return { presetId: "gemini", providerName: "Gemini" }
  if (token.includes("openrouter"))
    return { presetId: "openrouter", providerName: "OpenRouter" }
  if (token.includes("ollama") || token.includes("llama") || token.includes("qwen"))
    return { presetId: "ollama", providerName: "Ollama" }
  return { presetId: "custom", providerName: "默认供应商" }
}

/** 将候选模型按供应商分组，优先使用后端供应商摘要，缺失时回退推断结果。 */
export function groupModelsByProvider(
  models: ChatModel[],
  providers: ChatProvider[]
): ProviderModelGroup[] {
  const providerMap = new Map(providers.map((item) => [item.id, item]))
  const presetNameMap = new Map<string, string>(
    PROVIDER_PRESETS.map((preset) => [preset.id, preset.name])
  )
  const groups = new Map<string, ProviderModelGroup>()

  for (const model of models) {
    const matched = model.providerId
      ? providerMap.get(model.providerId)
      : undefined
    const inferred = inferProviderPreset(model.modelId, model.name)
    const key = matched?.id ?? model.providerId ?? inferred.presetId
    const presetId = matched?.presetId ?? inferred.presetId
    const providerName =
      matched?.name || presetNameMap.get(presetId) || inferred.providerName

    let group = groups.get(key)
    if (!group) {
      group = {
        providerId: key,
        providerName,
        presetId,
        models: [],
      }
      groups.set(key, group)
    }
    group.models.push({
      id: model.id,
      name: model.name,
      modelId: model.modelId,
    })
  }

  return [...groups.values()]
}

export const MODEL_ITEM_ICON = SparklesIcon
