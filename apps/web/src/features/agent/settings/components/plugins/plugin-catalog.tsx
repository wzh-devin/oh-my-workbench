import type { LucideIcon } from "lucide-react"
import { BookOpenIcon, DatabaseIcon, PlugIcon } from "lucide-react"

export const PLUGIN_TYPES = [
  { id: "app", label: "应用", icon: <PlugIcon aria-hidden="true" /> },
  { id: "skill", label: "技能", icon: <BookOpenIcon aria-hidden="true" /> },
  { id: "mcp", label: "MCP", icon: <DatabaseIcon aria-hidden="true" /> },
] as const

export type Plugin = {
  id: string
  name: string
  type: "app" | "skill" | "mcp"
  description: string
  permissions: string[]
  icon: LucideIcon
  guide?: {
    overview: string
    features: string[]
    steps: string[]
    examples: string[]
  }
}

/** 插件目录默认为空，待接入真实插件市场后端接口后由接口提供。 */
export const PLUGIN_CATALOG: Plugin[] = []
