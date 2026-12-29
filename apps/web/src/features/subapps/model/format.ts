import {
  ACTION_EFFECT,
  BUILD_PHASE,
  CONTAINER_SOURCE,
  ROLLOUT_PHASE,
  type ContainerBuild,
  DEPLOYMENT_STATUS,
  ENV_STAGE,
  EVENT_KIND,
  SUB_APP_STATUS,
  type ActionEffect,
  type DeploymentStatus,
  type EnvStage,
  type EventKind,
  type Manifest,
  type SubAppStatus,
} from "./types"

type BadgeVariant =
  | "success-light"
  | "destructive-light"
  | "warning-light"
  | "info-light"
  | "outline"

export const APP_STATUS_META: Record<
  SubAppStatus,
  { label: string; variant: BadgeVariant }
> = {
  [SUB_APP_STATUS.RUNNING]: { label: "运行中", variant: "success-light" },
  [SUB_APP_STATUS.UNHEALTHY]: { label: "不可用", variant: "destructive-light" },
  [SUB_APP_STATUS.UNKNOWN]: { label: "待确认", variant: "warning-light" },
  [SUB_APP_STATUS.SLEEPING]: { label: "休眠中", variant: "info-light" },
  [SUB_APP_STATUS.FAILED]: { label: "部署失败", variant: "destructive-light" },
  [SUB_APP_STATUS.STOPPED]: { label: "已停用", variant: "outline" },
  [SUB_APP_STATUS.DRAFT]: { label: "未部署", variant: "warning-light" },
}

export const DEPLOYMENT_STATUS_META: Record<
  DeploymentStatus,
  { label: string; variant: BadgeVariant }
> = {
  [DEPLOYMENT_STATUS.LIVE]: { label: "线上", variant: "success-light" },
  [DEPLOYMENT_STATUS.RUNNING]: { label: "部署中", variant: "info-light" },
  [DEPLOYMENT_STATUS.FAILED]: { label: "失败", variant: "destructive-light" },
  [DEPLOYMENT_STATUS.SUPERSEDED]: { label: "已替换", variant: "outline" },
}

/** 组件角色决定入口，API 和 SSR 都由同一类 HTTP 服务承接。 */
export function manifestLabel(manifest: Manifest) {
  const { web, api } = manifest.components
  if (web && api) return "静态页面 + HTTP 服务"
  return web ? "静态页面" : "HTTP 服务"
}

export const STAGE_LABEL: Record<EnvStage, string> = {
  [ENV_STAGE.BUILD]: "构建期",
  [ENV_STAGE.RUNTIME]: "运行期",
}

export const EVENT_KIND_LABEL: Record<EventKind, string> = {
  [EVENT_KIND.DEPLOY]: "部署",
  [EVENT_KIND.RELEASE]: "制品",
  [EVENT_KIND.CONFIG]: "配置",
  [EVENT_KIND.HEALTH]: "健康检查",
  [EVENT_KIND.CONTROL]: "启停",
}

/** 操作权限的展示名称。 */
export const EFFECT_ORDER: {
  value: ActionEffect
  label: string
}[] = [
  { value: ACTION_EFFECT.READ, label: "读" },
  { value: ACTION_EFFECT.SENSITIVE, label: "敏感读" },
  { value: ACTION_EFFECT.UPLOAD, label: "上传" },
  { value: ACTION_EFFECT.WRITE, label: "写" },
  { value: ACTION_EFFECT.DESTRUCTIVE, label: "删除级" },
]

/** 构建时间线区分镜像、工作区版本和外部源码。 */
export function buildPhaseLabel(job: ContainerBuild, phase = job.phase) {
  if (
    phase === BUILD_PHASE.BUILDING &&
    job.source.kind === CONTAINER_SOURCE.WORKSPACE
  )
    return "构建工作区版本"
  if (phase === BUILD_PHASE.BUILDING)
    return job.source.kind === CONTAINER_SOURCE.IMAGE ? "拉取镜像" : "构建镜像"
  return phaseLabels[phase]
}

export const phaseLabels: Record<ContainerBuild["phase"], string> = {
  [BUILD_PHASE.RESOLVING]: "解析来源",
  [BUILD_PHASE.BUILDING]: "准备镜像",
  [BUILD_PHASE.REGISTERING]: "登记版本",
  [BUILD_PHASE.DEPLOYING]: "部署与健康检查",
  [BUILD_PHASE.READY]: "待部署",
  [BUILD_PHASE.REVIEW]: "待确认",
  [BUILD_PHASE.LIVE]: "发布成功",
  [BUILD_PHASE.UNCHANGED]: "版本相同",
  [BUILD_PHASE.FAILED]: "失败",
}

export const STEP_LABEL: Record<string, string> = {
  validate: "校验",
  [ROLLOUT_PHASE.PREPARE]: "准备与启动",
  health: "健康检查",
  [ROLLOUT_PHASE.SWITCH]: "验证路由与切换流量",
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

export const ANSI_ESCAPE_RE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`,
  "g"
)

/** 清理日志和错误摘要中的 ANSI 颜色转义符，避免表格与详情出现乱码。 */
export function stripAnsi(text: string): string {
  return text
    .replace(ANSI_ESCAPE_RE, "")
    .replace(/\[(?:\d{1,3};)*\d{1,3}m/g, "")
    .trim()
}
