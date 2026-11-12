import type { LucideIcon } from "lucide-react"
import {
  BookOpenIcon,
  CodeIcon,
  DatabaseIcon,
  FileTextIcon,
  FilesIcon,
  FolderIcon,
  GitBranchIcon,
  ListTodoIcon,
  MailIcon,
  PlugIcon,
} from "lucide-react"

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
}

// shortcut: 目录仅为页面静态元数据，接入真实市场后替换；不代表插件可执行或已安装。
export const PLUGIN_CATALOG: Plugin[] = [
  {
    id: "mail",
    name: "邮箱",
    type: "app",
    description: "搜索邮件、整理收件箱与跟进事项",
    permissions: ["读取邮件", "管理邮件"],
    icon: MailIcon,
  },
  {
    id: "todos",
    name: "待办",
    type: "app",
    description: "查找待办、安排计划与更新进度",
    permissions: ["读取待办", "管理待办"],
    icon: ListTodoIcon,
  },
  {
    id: "assets",
    name: "资产",
    type: "app",
    description: "检索文件与管理工作资料",
    permissions: ["读取文件", "管理文件"],
    icon: FilesIcon,
  },
  {
    id: "mail-summary",
    name: "邮件整理",
    type: "skill",
    description: "提取邮件要点、待办与截止时间",
    permissions: ["读取所选邮件"],
    icon: MailIcon,
  },
  {
    id: "code-review",
    name: "代码审查",
    type: "skill",
    description: "检查代码改动中的问题与回归风险",
    permissions: ["读取所选代码"],
    icon: CodeIcon,
  },
  {
    id: "document-summary",
    name: "文档摘要",
    type: "skill",
    description: "整理文档要点与行动项",
    permissions: ["读取所选文档"],
    icon: FileTextIcon,
  },
  {
    id: "filesystem",
    name: "文件系统",
    type: "mcp",
    description: "连接本地目录与文件工具",
    permissions: ["访问授权目录"],
    icon: FolderIcon,
  },
  {
    id: "git",
    name: "Git",
    type: "mcp",
    description: "查看仓库状态、提交与代码差异",
    permissions: ["访问授权仓库"],
    icon: GitBranchIcon,
  },
  {
    id: "database",
    name: "数据库",
    type: "mcp",
    description: "连接数据库与查询工具",
    permissions: ["访问授权数据库"],
    icon: DatabaseIcon,
  },
]
