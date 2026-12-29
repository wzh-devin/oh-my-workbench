import { z } from "zod"

export const ACTIVITY_CAPABILITY = {
  MAIL: "mail.activity",
  ASSETS: "assets.activity",
} as const
export const PNG_ICON_PREFIX = "data:image/png;base64,"
export const APP_ICON = {
  NOTEBOOK_PEN: "lucide:notebook-pen",
  LIST_CHECKS: "lucide:list-checks",
  LIST_TODO: "lucide:list-todo",
  CALENDAR: "lucide:calendar",
  CLOCK: "lucide:clock",
  FOLDER: "lucide:folder",
  FILES: "lucide:files",
  MAIL: "lucide:mail",
  BOOK_OPEN: "lucide:book-open",
  DATABASE: "lucide:database",
  GLOBE: "lucide:globe",
  CHART_COLUMN: "lucide:chart-column",
  TERMINAL: "lucide:terminal",
  CODE: "lucide:code",
  BOT: "lucide:bot",
  IMAGE: "lucide:image",
  MUSIC: "lucide:music",
  MESSAGE_SQUARE: "lucide:message-square",
  SETTINGS: "lucide:settings",
  STAR: "lucide:star",
} as const
export type AppIconName = (typeof APP_ICON)[keyof typeof APP_ICON]

/** Only authenticated routes for active pages are eligible for embedded navigation. */
export const navigationSchema = z.array(
  z
    .object({
      id: z.string().regex(/^[a-z][a-z0-9-]{2,31}$/),
      name: z.string().min(1),
      icon: z.string().optional(),
      installation: z.string().regex(/^[1-9]\d*$/),
      deployment: z.string().regex(/^[1-9]\d*$/),
      enabled: z.literal(true),
      href: z.string().startsWith("/apps/open?"),
    })
    .transform((entry, ctx) => {
      const query = new URLSearchParams(entry.href.slice("/apps/open?".length))
      const path = query.get("return")
      if (
        query.get("app") !== entry.id ||
        query.get("installation") !== entry.installation ||
        !path?.startsWith("/") ||
        path.startsWith("//")
      ) {
        ctx.addIssue({ code: "custom", message: "应用入口无效" })
        return z.NEVER
      }
      return { ...entry, path }
    })
)
export type NavigationApp = z.infer<typeof navigationSchema>[number]

const externalApp = z.object({
  summary: z.string().trim().optional(),
  icon: z.string().optional(),
  external: z.literal(true),
  id: z.string().regex(/^[a-z][a-z0-9-]{2,31}$/),
  name: z.string().min(1),
  version: z.string().min(1),
})
const installedApp = externalApp
  .extend({
    system: z.literal(true).optional(),
    installation: z.string().regex(/^[1-9]\d*$/),
    releaseId: z.string().regex(/^[1-9]\d*$/),
    installedDigest: z.string().regex(/^[0-9a-f]{64}$/),
    deployment: z
      .string()
      .regex(/^[1-9]\d*$/)
      .optional(),
    capabilities: z.record(z.string(), z.string()).optional(),
    published: z.boolean().optional(),
    href: z.string(),
    enabled: z.boolean(),
  })
  .refine((item) => {
    if (!item.href) return true
    if (!item.enabled || !item.href.startsWith("/apps/open?")) return false
    const query = new URLSearchParams(item.href.slice("/apps/open?".length))
    return (
      query.get("app") === item.id &&
      query.get("installation") === item.installation
    )
  })
export const catalogSchema = z.array(
  externalApp.extend({ digest: z.string().regex(/^[0-9a-f]{64}$/) })
)
export type CatalogOffer = z.infer<typeof catalogSchema>[number]
export const installationSchema = installedApp
// A source installation may have an ID before its first build, but cannot serve traffic yet.
const systemDraft = externalApp.omit({ version: true }).extend({
  system: z.literal(true),
  installation: z.string().regex(/^[1-9]\d*$/),
  enabled: z.literal(false),
  href: z.literal(""),
  published: z.never().optional(),
  releaseId: z.never().optional(),
  version: z.never().optional(),
  installedDigest: z.never().optional(),
  deployment: z.never().optional(),
  capabilities: z.never().optional(),
})
export const preparedSystemSchema = z.union([installedApp, systemDraft])
export const marketSchema = z.array(
  z.union([installedApp, systemDraft.partial({ installation: true })])
)
export type MarketEntry = z.infer<typeof marketSchema>[number]

/** 后端应用容器的状态：没有容器、运行中、空闲休眠。 */
export const INSTANCE_STATE = {
  NONE: "none",
  RUNNING: "running",
  SLEEPING: "sleeping",
} as const
export type InstanceState = (typeof INSTANCE_STATE)[keyof typeof INSTANCE_STATE]

/** 应用状态，由线上部署、停用标记和最近一次健康检查推导。 */
export const SUB_APP_STATUS = {
  DRAFT: "draft",
  RUNNING: "running",
  UNHEALTHY: "unhealthy",
  SLEEPING: "sleeping",
  UNKNOWN: "unknown",
  STOPPED: "stopped",
  FAILED: "failed",
} as const
export type SubAppStatus = (typeof SUB_APP_STATUS)[keyof typeof SUB_APP_STATUS]

/** 部署状态。 */
export const DEPLOYMENT_STATUS = {
  RUNNING: "running",
  LIVE: "live",
  FAILED: "failed",
  SUPERSEDED: "superseded",
} as const
export type DeploymentStatus =
  (typeof DEPLOYMENT_STATUS)[keyof typeof DEPLOYMENT_STATUS]

/** 部署步骤的结果。 */
export const STEP_STATUS = {
  DONE: "done",
  FAILED: "failed",
  SKIPPED: "skipped",
} as const
export type StepStatus = (typeof STEP_STATUS)[keyof typeof STEP_STATUS]

/** 变量阶段：构建期的值会进入浏览器，不能是 secret。 */
export const ENV_STAGE = { BUILD: "build", RUNTIME: "runtime" } as const
export type EnvStage = (typeof ENV_STAGE)[keyof typeof ENV_STAGE]

/** 事件分类。 */
export const EVENT_KIND = {
  RELEASE: "release",
  CONFIG: "config",
  DEPLOY: "deploy",
  HEALTH: "health",
  CONTROL: "control",
} as const
export type EventKind = (typeof EVENT_KIND)[keyof typeof EVENT_KIND]

/** 事件级别。 */
export const EVENT_LEVEL = {
  INFO: "info",
  WARN: "warn",
  ERROR: "error",
} as const
export type EventLevel = (typeof EVENT_LEVEL)[keyof typeof EVENT_LEVEL]

/** action 的影响级别，按严格程度从低到高。 */
export const ACTION_EFFECT = {
  READ: "read",
  SENSITIVE: "sensitive",
  UPLOAD: "upload",
  WRITE: "write",
  DESTRUCTIVE: "destructive",
} as const
export type ActionEffect = (typeof ACTION_EFFECT)[keyof typeof ACTION_EFFECT]

export type EnvDeclaration = {
  key: string
  stage: EnvStage
  secret?: boolean
  required?: boolean
  description?: string
}

export type ScopeDeclaration = {
  name: string
  title: string
  description?: string
}

export type ActionDeclaration = {
  capability?: string
  requires?: string[]
  input: Record<string, unknown>
  preload?: boolean
  maxResultBytes?: number
  mode: string
  title: string
  description?: string
  effect: ActionEffect
}

export type Resources = {
  memoryMiB?: number
  cpuMilli?: number
  idleMinutes?: number
}

export const MANIFEST_VERSION = { COMPONENTS: 1 } as const
export const COMPONENT_TYPE = {
  STATIC: "static",
  CONTAINER: "container",
} as const

type WebComponent = {
  type: typeof COMPONENT_TYPE.STATIC
  root: string
  entry: string
  spaFallback: boolean
}

type ApiComponent = {
  type: typeof COMPONENT_TYPE.CONTAINER
  image: string
  port: number
  healthCheckPath: string
}

type ManifestBase = {
  description?: string
  icon?: string
  name: string
  env?: EnvDeclaration[]
  deploymentEgress?: boolean
  egress?: string[]
  resources?: Resources
  scopes?: ScopeDeclaration[]
  actions?: ActionDeclaration[]
}

export type Manifest = ManifestBase & {
  schemaVersion: typeof MANIFEST_VERSION.COMPONENTS
  navigation?: { path: string }
  components:
    | { web: WebComponent; api?: ApiComponent }
    | { web?: never; api: ApiComponent }
}

export const BUILD_PHASE = {
  RESOLVING: "resolving",
  BUILDING: "building",
  REGISTERING: "registering",
  DEPLOYING: "deploying",
  READY: "ready",
  REVIEW: "review",
  LIVE: "live",
  UNCHANGED: "unchanged",
  FAILED: "failed",
} as const
export const ROLLOUT_PHASE = { PREPARE: "prepare", SWITCH: "switch" } as const
export type RolloutPhase = (typeof ROLLOUT_PHASE)[keyof typeof ROLLOUT_PHASE]

const deploymentSummarySchema = z.object({
  phase: z.enum(ROLLOUT_PHASE).optional(),
  number: z.number().int(),
  status: z.enum(DEPLOYMENT_STATUS),
  createdAt: z.string(),
})
export type DeploymentSummary = z.infer<typeof deploymentSummarySchema>

const appSummarySchema = z.object({
  icon: z.string().optional(),
  activeBuildPhase: z.enum(BUILD_PHASE).optional(),
  system: z.boolean().optional(),
  id: z.string().regex(/^[1-9]\d*$/),
  slug: z.string(),
  name: z.string(),
  summary: z.string(),
  status: z.enum(SUB_APP_STATUS),
  lastCheckedAt: z.iso.datetime({ offset: true }).nullable(),
  statusDetail: z.string(),
  url: z.string(),
  liveRelease: z.number().int(),
  liveVersion: z.string(),
  pendingVersion: z.string(),
  liveConfig: z.number().int(),
  pendingRelease: z.number().int(),
  availability: z.number().min(0).max(1).nullable(),
  requests24h: z.number().int().nonnegative(),
  lastDeployment: deploymentSummarySchema.nullable(),
  version: z.number().int(),
  updatedAt: z.string(),
})
export type SubAppSummary = z.infer<typeof appSummarySchema>

export const appListSchema = z.object({
  gateway: z.object({
    builderApps: z.array(z.string()).optional(),
    enabled: z.boolean(),
    domain: z.string(),
  }),
  items: z.array(appSummarySchema),
})
export type SubAppList = z.infer<typeof appListSchema>

export const APP_SCOPE = {
  MONITOR: "monitor",
  ALL: "all",
  RUNNING: "running",
  ATTENTION: "attention",
  PENDING: "pending",
  STOPPED: "stopped",
  MARKET: "market",
} as const
export type AppScope = (typeof APP_SCOPE)[keyof typeof APP_SCOPE]

export const MARKET_PATH = "/apps?view=" + APP_SCOPE.MARKET

const checkCountsSchema = z
  .object({
    total: z.number().int().nonnegative(),
    passed: z.number().int().nonnegative(),
  })
  .refine(({ passed, total }) => passed <= total)

export const monitorSchema = appListSchema
  .extend({
    generatedAt: z.iso.datetime({ offset: true }),
    hours: z.record(z.string(), z.array(checkCountsSchema).length(24)),
  })
  .refine(({ items, hours }) => items.every((app) => hours[app.id]))
export type AppMonitor = z.infer<typeof monitorSchema>

export const PROJECT_SOURCE = {
  CONTAINER: "container",
  UPLOAD: "upload",
} as const
export type ProjectSource = (typeof PROJECT_SOURCE)[keyof typeof PROJECT_SOURCE]
export const CONTAINER_SOURCE = {
  WORKSPACE: "build",
  GIT: "git",
  LOCAL: "local",
  IMAGE: "image",
} as const
export type ContainerKind =
  (typeof CONTAINER_SOURCE)[keyof typeof CONTAINER_SOURCE]
const containerSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal(CONTAINER_SOURCE.WORKSPACE),
    workspaceId: z.string(),
    root: z.string(),
  }),
  z.object({
    kind: z.literal(CONTAINER_SOURCE.GIT),
    repository: z.string(),
    branch: z.string(),
    root: z.string(),
  }),
  z.object({ kind: z.literal(CONTAINER_SOURCE.LOCAL), root: z.string() }),
  z.object({
    kind: z.literal(CONTAINER_SOURCE.IMAGE),
    image: z.string(),
    port: z.number().int(),
    health: z.string(),
  }),
])
export type ContainerSource = z.infer<typeof containerSourceSchema>

const buildTime = z.iso.datetime({ offset: true })
export const containerBuildSchema = z.object({
  steps: z
    .array(
      z.object({
        phase: z.enum(BUILD_PHASE),
        at: buildTime,
        logs: z
          .array(z.object({ at: buildTime, message: z.string() }))
          .optional(),
        omitted: z.number().int().nonnegative().optional(),
      })
    )
    .min(1),
  id: z.string().min(1),
  source: containerSourceSchema,
  phase: z.enum(BUILD_PHASE),
  publish: z.boolean(),
  revision: z.string(),
  releaseId: z.string().optional(),
  message: z.string(),
  createdAt: buildTime,
  finishedAt: buildTime.optional(),
})
export type ContainerBuild = z.infer<typeof containerBuildSchema>

export type SubAppDetail = SubAppSummary & {
  nextReleaseVersion: string
  systemSource?: boolean
  buildEnabled?: boolean
  // 旧工作区版本首次检查时由服务端查找项目目录。
  buildSource?:
    | ContainerSource
    | {
        kind: typeof CONTAINER_SOURCE.WORKSPACE
        workspaceId?: never
        root?: never
      }
  liveReleaseId?: string
  liveRevision?: string
  catalogReleaseId?: string
  liveDeploymentId: string
  liveManifest: Manifest | null
  createdAt: string
}

export const VERSION_TAB = {
  RELEASES: "releases",
  CONFIGS: "configs",
  HISTORY: "history",
} as const
export const DEPLOY_STEP = {
  ENV: "env",
  INFRA: "infra",
  ACTIONS: "actions",
  REVIEW: "review",
} as const
export type DeployStep = (typeof DEPLOY_STEP)[keyof typeof DEPLOY_STEP]

export const RELEASE_SOURCE = {
  BUILD: CONTAINER_SOURCE.WORKSPACE,
  UPLOAD: "upload",
  CATALOG: "catalog",
} as const
export const releaseVersionPattern =
  /^v(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/
export type Release = {
  version: string
  provenance?: { source: ContainerSource; revision: string }
  id: string
  number: number
  digest: string
  webDigest?: string
  imageDigest?: string
  indexDigest?: string
  platform?: string
  sizeBytes: number
  fileCount: number
  manifest: Manifest
  source: string
  live: boolean
  createdAt: string
}

export type EnvValue = {
  key: string
  stage: EnvStage
  secret: boolean
  value: string
  hasValue: boolean
}

export type SubAppConfig = {
  scopes: string[]
  releaseId: string
  id: string
  number: number
  env: EnvValue[]
  egress: string[] | null
  resources: Resources
  live: boolean
  createdAt: string
}

export type DeployDraft = {
  liveDeploymentId: string
  release: Release
  base: SubAppConfig | null
  live: Release | null
  defaults: Resources
  runtimeIssue: string
}

export type BuildDraft = Pick<
  DeployDraft,
  "base" | "defaults" | "runtimeIssue"
> & {
  revision: string
  manifest: Manifest
  reuse: boolean
}

export type DeploymentStep = {
  console?: RuntimeLogs["lines"]
  name: string
  status: StepStatus
  detail: string
  durationMs: number
}

export const DEPLOYMENT_TRIGGER = {
  DEPLOY: "deploy",
  ROLLBACK: "rollback",
} as const
export type DeploymentTrigger =
  (typeof DEPLOYMENT_TRIGGER)[keyof typeof DEPLOYMENT_TRIGGER]

export type Deployment = {
  phase?: RolloutPhase
  id: string
  number: number
  status: DeploymentStatus
  trigger: DeploymentTrigger
  recovery?: string
  releaseNumber: number
  releaseVersion: string
  configNumber: number
  rollbackOf: number
  steps: DeploymentStep[]
  error: string
  deployedBy: string
  createdAt: string
  finishedAt: string | null
}

export const LOG_STREAM = { STDOUT: "stdout", STDERR: "stderr" } as const
export type LogStream = (typeof LOG_STREAM)[keyof typeof LOG_STREAM]

export const runtimeLogsSchema = z.object({
  deploymentId: z
    .string()
    .regex(/^[1-9]\d*$/)
    .optional(),
  notice: z.string().optional(),
  lines: z.array(
    z.object({
      stream: z.enum(LOG_STREAM),
      createdAt: z.iso.datetime({ offset: true }),
      message: z.string(),
    })
  ),
})
export type RuntimeLogs = z.infer<typeof runtimeLogsSchema>

export type SubAppEvent = {
  id: string
  kind: EventKind
  level: EventLevel
  message: string
  createdAt: string
}

export type HealthCheck = {
  ok: boolean
  latencyMs: number
  detail: string
  checkedAt: string
}

export type TrafficBucket = {
  bucket: string
  requests: number
  clientErrors: number
  serverErrors: number
  avgLatencyMs: number
  maxLatencyMs: number
}

export type SubAppHealth = {
  generatedAt: string
  instance: InstanceState
  instanceSince: string | null
  availability: number | null
  requests: number
  errorRate: number | null
  avgLatencyMs: number | null
  maxLatencyMs: number
  checkCounts: z.infer<typeof checkCountsSchema>
  checks: HealthCheck[]
  traffic: TrafficBucket[]
  events: SubAppEvent[]
}

export type EnvValueInput = {
  /** 仅自定义变量提交，清单变量沿用制品声明。 */
  secret?: boolean
  key: string
  value: string
  keep: boolean
}

export type ConfigInput = {
  scopes: string[]
  env: EnvValueInput[]
  egress: string[]
  resources: Resources
}
