import { z } from "zod"

export const SYSTEM_APP = {
  MAIL: "mail",
  ASSETS: "assets",
} as const
export type SystemApp = (typeof SYSTEM_APP)[keyof typeof SYSTEM_APP]

const externalApp = z.object({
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
    operations: z.record(z.string(), z.string()).optional(),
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
export const installationSchema = installedApp
export const marketSchema = z.array(
  z.union([
    installedApp,
    // A shipped service has no installation or route until its first activation.
    externalApp.pick({ external: true, id: true, name: true }).extend({
      system: z.literal(true),
      enabled: z.literal(false),
      href: z.literal(""),
      installation: z.never().optional(),
      published: z.never().optional(),
    }),
    z
      .object({
        external: z.literal(false).optional(),
        id: z.enum(SYSTEM_APP),
        name: z.string().min(1),
        href: z.string(),
        enabled: z.boolean(),
      })
      .refine((item) => item.href === "/" + item.id),
  ])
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

export type ActionDeclaration = {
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
  name: string
  env?: EnvDeclaration[]
  deploymentEgress?: boolean
  egress?: string[]
  resources?: Resources
  actions?: ActionDeclaration[]
}

export type Manifest = ManifestBase & {
  schemaVersion: typeof MANIFEST_VERSION.COMPONENTS
  navigation?: { path: string }
  components:
    | { web: WebComponent; api?: ApiComponent }
    | { web?: never; api: ApiComponent }
  uses?: { appId: string; mode: string; reason: string }[]
}

export type DeploymentSummary = {
  number: number
  status: DeploymentStatus
  createdAt: string
}

export type SubAppSummary = {
  system?: boolean
  id: string
  slug: string
  name: string
  summary: string
  status: SubAppStatus
  url: string
  liveRelease: number
  liveConfig: number
  pendingRelease: number
  availability: number | null
  requests24h: number
  lastDeployment: DeploymentSummary | null
  version: number
  updatedAt: string
}

export type SubAppList = {
  gateway: { enabled: boolean; domain: string }
  items: SubAppSummary[]
}

export type SubAppDetail = SubAppSummary & {
  catalogReleaseId?: string
  liveDeploymentId: string
  liveManifest: Manifest | null
  createdAt: string
}

export type Release = {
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

export type ActionSetting = {
  mode: string
  enabled: boolean
  effect: ActionEffect
}

export type UseGrant = {
  appId: string
  installationId: string
  mode: string
  contract: string
  effect: ActionEffect
}

export type SubAppConfig = {
  releaseId: string
  id: string
  number: number
  env: EnvValue[]
  egress: string[] | null
  resources: Resources
  actions: ActionSetting[] | null
  uses: UseGrant[] | null
  live: boolean
  createdAt: string
}

export type DeployDraft = {
  release: Release
  base: SubAppConfig | null
  live: Release | null
  defaults: Resources
  availableUses: UseGrant[]
  allowedEffects: Record<string, ActionEffect[]>
  runtimeIssue: string
}

export type DeploymentStep = {
  name: string
  status: StepStatus
  detail: string
  durationMs: number
}

export type Deployment = {
  id: string
  number: number
  status: DeploymentStatus
  trigger: "deploy" | "rollback"
  releaseNumber: number
  configNumber: number
  rollbackOf: number
  steps: DeploymentStep[]
  error: string
  deployedBy: string
  createdAt: string
  finishedAt: string | null
}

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
  checks: HealthCheck[]
  traffic: TrafficBucket[]
  events: SubAppEvent[]
}

export type EnvValueInput = {
  key: string
  value: string
  keep: boolean
}

export type ConfigInput = {
  env: EnvValueInput[]
  egress: string[]
  resources: Resources
  actions: ActionSetting[]
  uses: UseGrant[]
}
