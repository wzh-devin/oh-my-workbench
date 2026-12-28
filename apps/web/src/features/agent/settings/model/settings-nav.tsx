import { ArchiveIcon, BlocksIcon, BrainCircuitIcon } from "lucide-react"

export const AGENT_SETTINGS_ITEMS = [
  {
    id: "models",
    label: "模型设置",
    href: "/agent/settings/models",
    icon: <BrainCircuitIcon aria-hidden="true" />,
  },
  {
    id: "plugins",
    label: "插件市场",
    href: "/agent/settings/plugins",
    icon: <BlocksIcon aria-hidden="true" />,
  },
  {
    id: "archive",
    label: "归档桶",
    href: "/agent/settings/archive",
    icon: <ArchiveIcon aria-hidden="true" />,
  },
]
