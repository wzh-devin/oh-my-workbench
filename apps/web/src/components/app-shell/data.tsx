import { type ReactNode } from "react"
import { SETTINGS_SECTIONS } from "@/features/settings/components/data"
import { CURRENT_USER } from "@/lib/workspace/team"
import {
  BoxIcon,
  BoxesIcon,
  ServerIcon,
  LayersIcon,
  FolderCodeIcon,
  BlocksIcon,
  BotIcon,
  BrainCircuitIcon,
  SettingsIcon,
} from "lucide-react"

// ── Types ──

export type NavItem = {
  id: string
  label: string
  href: string
  icon: ReactNode
  /** The page puts its own actions in the header, in place of Publish */
  pageActions?: boolean
  hidden?: boolean
  footer?: boolean
}

export type InnerNavItem = {
  id: string
  label: string
  icon: ReactNode
  /** A route of its own; the route then decides which item is active */
  href?: string
  /** Place this page’s control at the end of its breadcrumb. */
  breadcrumbAction?: boolean
  isActive?: boolean
  badge?: number
}

export type InnerNavSection = {
  id: string
  title: string
  items: InnerNavItem[]
  action?: ReactNode
}

export type InnerNavData = {
  sections: InnerNavSection[]
  footer?: ReactNode
  /**
   * The page puts its own content in the panel, in place of `sections`. The
   * value is the panel's accessible name.
   */
  pagePanel?: string
}

// ── Data ──

// The signed-in user, from the workspace team (lib/workspace/team.ts).
export const USER = {
  name: CURRENT_USER.name,
  email: CURRENT_USER.email,
  initials: CURRENT_USER.initials,
  avatar: CURRENT_USER.avatarSrc,
} as const

export const NAV_ITEMS: NavItem[] = [
  {
    id: "agent",
    label: "Agent",
    href: "/agent",
    icon: <BotIcon aria-hidden="true" />,
    pageActions: true,
  },
  {
    id: "apps",
    label: "应用",
    href: "/apps",
    icon: <BlocksIcon aria-hidden="true" />,
    pageActions: true,
  },
  {
    id: "sandboxes",
    label: "沙箱",
    href: "/sandboxes",
    icon: <BoxIcon aria-hidden="true" />,
    pageActions: true,
  },
  {
    id: "agent-builder",
    hidden: true,
    label: "AI Agent Builder",
    href: "/agent-builder",
    icon: <BotIcon aria-hidden="true" />,
    pageActions: true,
  },
  {
    id: "agents",
    hidden: true,
    label: "Agents",
    href: "/agents",
    icon: <BrainCircuitIcon aria-hidden="true" />,
    pageActions: true,
  },
  {
    id: "settings",
    footer: true,
    label: "设置",
    href: "/settings",
    icon: <SettingsIcon aria-hidden="true" />,
    pageActions: true,
  },
]

// Each section uses the shared inner sidebar or supplies its own panel.
export const INNER_NAV: Record<string, InnerNavData> = {
  agent: { sections: [], pagePanel: "Agent 会话" },
  apps: { sections: [], pagePanel: "应用导航" },
  sandboxes: {
    sections: [
      {
        id: "config",
        title: "沙箱管理",
        items: [
          {
            id: "workspaces",
            label: "工作区环境",
            href: "/sandboxes",
            breadcrumbAction: true,
            icon: <FolderCodeIcon aria-hidden="true" />,
          },
          {
            id: "profiles",
            label: "环境模板",
            href: "/sandboxes/profiles",
            icon: <LayersIcon aria-hidden="true" />,
          },
          {
            id: "images",
            label: "工具镜像",
            href: "/sandboxes/images",
            icon: <BoxesIcon aria-hidden="true" />,
          },
        ],
      },
      {
        id: "runtime",
        title: "运行管理",
        items: [
          {
            id: "running",
            label: "运行实例",
            href: "/sandboxes/running",
            icon: <ServerIcon aria-hidden="true" />,
          },
        ],
      },
    ],
  },
  "agent-builder": {
    sections: [],
    pagePanel: "Step library",
  },
  // Each item is a route of its own (/settings/<section>).
  settings: {
    sections: SETTINGS_SECTIONS.map((section) => ({
      id: section.id,
      title: section.label,
      items: section.items.map((item) => ({
        id: item.value,
        label: item.label,
        icon: item.icon,
        href: `/settings/${item.value}`,
      })),
    })),
  },
}
