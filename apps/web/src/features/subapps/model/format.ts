import {
  ACTION_EFFECT,
  DEPLOYMENT_STATUS,
  ENV_STAGE,
  EVENT_KIND,
  STORAGE_KIND,
  SUB_APP_RUNTIME,
  SUB_APP_STATUS,
  type ActionEffect,
  type DeploymentStatus,
  type EnvStage,
  type EventKind,
  type Manifest,
  type StorageKind,
  type SubAppStatus,
} from "./types"

type BadgeVariant =
  | "success-light"
  | "destructive-light"
  | "warning-light"
  | "info-light"
  | "secondary"

export const APP_STATUS_META: Record<
  SubAppStatus,
  { label: string; variant: BadgeVariant }
> = {
  [SUB_APP_STATUS.RUNNING]: { label: "运行中", variant: "success-light" },
  [SUB_APP_STATUS.UNHEALTHY]: { label: "异常", variant: "destructive-light" },
  [SUB_APP_STATUS.FAILED]: { label: "部署失败", variant: "destructive-light" },
  [SUB_APP_STATUS.STOPPED]: { label: "已停用", variant: "secondary" },
  [SUB_APP_STATUS.DRAFT]: { label: "未部署", variant: "warning-light" },
}

export const DEPLOYMENT_STATUS_META: Record<
  DeploymentStatus,
  { label: string; variant: BadgeVariant }
> = {
  [DEPLOYMENT_STATUS.LIVE]: { label: "线上", variant: "success-light" },
  [DEPLOYMENT_STATUS.RUNNING]: { label: "部署中", variant: "info-light" },
  [DEPLOYMENT_STATUS.FAILED]: { label: "失败", variant: "destructive-light" },
  [DEPLOYMENT_STATUS.SUPERSEDED]: { label: "已替换", variant: "secondary" },
}

export const RUNTIME_LABEL: Record<string, string> = {
  [SUB_APP_RUNTIME.STATIC]: "静态",
  [SUB_APP_RUNTIME.DENO]: "Deno",
}

/** 组件角色决定入口，API 和 SSR 都由同一类 HTTP 服务承接。 */
export function manifestLabel(manifest: Manifest) {
  if (!manifest.components) return RUNTIME_LABEL[manifest.runtime]
  const { web, api } = manifest.components
  if (web && api) return "静态页面 + HTTP 服务"
  return web ? "静态页面" : "HTTP 服务"
}

export const STAGE_LABEL: Record<EnvStage, string> = {
  [ENV_STAGE.BUILD]: "构建期",
  [ENV_STAGE.RUNTIME]: "运行期",
}

export const STORAGE_LABEL: Record<StorageKind, string> = {
  [STORAGE_KIND.NONE]: "不使用存储",
  [STORAGE_KIND.SQLITE]: "托管 SQLite",
  [STORAGE_KIND.POSTGRES]: "自有 Postgres",
}

export const EVENT_KIND_LABEL: Record<EventKind, string> = {
  [EVENT_KIND.DEPLOY]: "部署",
  [EVENT_KIND.RELEASE]: "Release",
  [EVENT_KIND.CONFIG]: "配置",
  [EVENT_KIND.HEALTH]: "健康检查",
  [EVENT_KIND.CONTROL]: "启停",
}

/** action 级别，顺序即严格程度，供“只能调严”的选择使用。 */
export const EFFECT_ORDER: {
  value: ActionEffect
  label: string
  rank: number
}[] = [
  { value: ACTION_EFFECT.READ, label: "读", rank: 0 },
  { value: ACTION_EFFECT.SENSITIVE, label: "敏感读", rank: 1 },
  { value: ACTION_EFFECT.UPLOAD, label: "上传", rank: 2 },
  { value: ACTION_EFFECT.WRITE, label: "写", rank: 2 },
  { value: ACTION_EFFECT.DESTRUCTIVE, label: "删除级", rank: 3 },
]

export const STEP_LABEL: Record<string, string> = {
  validate: "校验",
  prepare: "准备文件",
  health: "健康检查",
  switch: "切换流量",
}

/** 百分比，保留一位小数；没有数据时显示占位。 */
export const formatPercent = (value: number | null) =>
  value === null ? "—" : `${(value * 100).toFixed(value === 1 ? 0 : 1)}%`

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

export const formatCount = (value: number) =>
  new Intl.NumberFormat("zh-CN", { notation: "compact" }).format(value)

/** 相对时间：一分钟内、几分钟前、几小时前，再久显示日期。 */
export const formatRelative = (value: string) => {
  // Reading the clock while rendering is intended: the label describes the moment it is shown,
  // and this client-only app has no server render to disagree with.
  const diff = Date.now() - new Date(value).getTime()
  if (diff < 60_000) return "刚刚"
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value))
}
