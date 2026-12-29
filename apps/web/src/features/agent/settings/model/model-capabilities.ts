import {
  BrainCircuitIcon,
  BracesIcon,
  DatabaseZapIcon,
  GitForkIcon,
  ImageIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react"

// 对话设置会影响工作台的消息处理。模型支持某种格式，不代表每次请求都要使用该格式。
export const chatCapabilities = [
  {
    key: "streaming",
    label: "流式输出",
    description: "边生成边显示回复",
    icon: ZapIcon,
    color:
      "fill-amber-400 text-amber-600 dark:fill-amber-300 dark:text-amber-300",
  },
  {
    key: "reasoning",
    label: "推理",
    description: "在对话中提供推理选项",
    icon: BrainCircuitIcon,
    color: "text-pink-600 dark:text-pink-400",
  },
  {
    key: "tools",
    label: "工具调用",
    description: "调用已连接的工具",
    icon: WrenchIcon,
    color: "text-blue-600 dark:text-blue-400",
  },
  {
    key: "vision",
    label: "图片识别",
    description: "读取对话中的图片",
    icon: ImageIcon,
    color: "text-violet-600 dark:text-violet-400",
  },
] as const

export const providerCapabilities = [
  {
    key: "parallelTools",
    label: "并行工具调用",
    description: "一次请求多个工具",
    icon: GitForkIcon,
    color: "text-cyan-600 dark:text-cyan-400",
  },
  {
    key: "structuredOutput",
    label: "结构化输出",
    description: "按指定格式返回 JSON",
    icon: BracesIcon,
    color: "text-emerald-600 dark:text-emerald-400",
  },
  {
    key: "promptCache",
    label: "提示词缓存",
    description: "复用相同的提示词前缀",
    icon: DatabaseZapIcon,
    color: "text-orange-600 dark:text-orange-400",
  },
] as const

export const modelCapabilities = [...chatCapabilities, ...providerCapabilities]
export type CapabilityOption = (typeof modelCapabilities)[number]
export type Capability = CapabilityOption["key"]
