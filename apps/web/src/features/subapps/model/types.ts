/** 旧版部署包的运行档。 */
export const SUB_APP_RUNTIME = { STATIC: "static", DENO: "deno" } as const
export type SubAppRuntime =
  (typeof SUB_APP_RUNTIME)[keyof typeof SUB_APP_RUNTIME]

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

/** 动态运行档的存储方式。 */
export const STORAGE_KIND = {
  NONE: "none",
  SQLITE: "managed_sqlite",
  POSTGRES: "postgres",
} as const
export type StorageKind = (typeof STORAGE_KIND)[keyof typeof STORAGE_KIND]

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

export const MANIFEST_VERSION = { COMPONENTS: 2 } as const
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
  egress?: string[]
  resources?: Resources
  actions?: ActionDeclaration[]
}

export type Manifest = ManifestBase &
  (
    | {
        runtime: SubAppRuntime
        entry?: string
        spaFallback?: boolean
        healthCheckPath?: string
        components?: never
        schemaVersion?: never
      }
    | {
        schemaVersion: typeof MANIFEST_VERSION.COMPONENTS
        runtime?: never
        entry?: never
        spaFallback?: never
        healthCheckPath?: never
        components:
          | { web: WebComponent; api?: ApiComponent }
          | { web?: never; api: ApiComponent }
        storage?: { kinds: StorageKind[] }
        uses?: { appId: string; mode: string; reason: string }[]
      }
  )

export type DeploymentSummary = {
  number: number
  status: DeploymentStatus
  createdAt: string
}

export type SubAppSummary = {
  id: string
  slug: string
  name: string
  summary: string
  runtime: SubAppRuntime | ""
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

export type SubAppConfig = {
  id: string
  number: number
  env: EnvValue[]
  storage: { kind: StorageKind; databaseHost: string }
  egress: string[] | null
  resources: Resources
  actions: ActionSetting[] | null
  live: boolean
  createdAt: string
}

export type DeployDraft = {
  release: Release
  base: SubAppConfig | null
  live: Release | null
  /** 服务器无法运行该运行档的原因，可以运行时为空串。 */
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
  stage: EnvStage
  secret: boolean
  value: string
  keep: boolean
}

export type ConfigInput = {
  env: EnvValueInput[]
  storage: { kind: StorageKind; databaseUrl: string; keepDatabaseUrl: boolean }
  egress: string[]
  resources: Resources
  actions: ActionSetting[]
}

export type LogLine = {
  time: string
  stream: "stdout" | "stderr"
  text: string
}

export type SubAppLogs = {
  state: InstanceState
  startedAt: string | null
  lines: LogLine[]
}
