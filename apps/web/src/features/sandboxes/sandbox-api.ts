import {
  PACKAGE_ACTION,
  PACKAGE_MANAGER,
  PACKAGE_SCOPE,
  PACKAGE_SOURCE,
  type PackageAction,
} from "@workbench/agent-tools/enums"
import { z } from "zod"
import {
  request,
  profileSchema,
  imageGrantSchema,
  type ImageGrant,
  environmentSchema,
  type SandboxProfile,
} from "@/features/agent/workspace/api/workspace-api"

export const SANDBOX_VIEW = {
  PROFILES: "profiles",
  IMAGES: "images",
  WORKSPACES: "workspaces",
  RUNNING: "running",
} as const
export const PURPOSE = {
  WORKSPACE: "workspace",
  BUILD: "build",
  APPLICATION: "application",
} as const
export const packageScopes = {
  [PACKAGE_SCOPE.IMAGE]: "镜像内置",
  [PACKAGE_SCOPE.SHARED]: "平台共享",
  [PACKAGE_SCOPE.WORKSPACE]: "工作区",
  [PACKAGE_SCOPE.PROJECT]: "项目",
}
const coordinate = z.object({
  manager: z.enum(PACKAGE_MANAGER),
  name: z.string(),
  version: z.string(),
  scope: z.enum(PACKAGE_SCOPE),
})
const installed = coordinate.extend({
  active: z.boolean().optional(),
  source: z.enum(PACKAGE_SOURCE),
})
// APK is read-only in image previews, not an installation option for workspaces.
export const IMAGE_MANAGER = { ...PACKAGE_MANAGER, APK: "apk" } as const
const imageInventory = z.object({
  items: z.array(
    installed.extend({
      manager: z.enum(IMAGE_MANAGER),
      source: z.literal(PACKAGE_SOURCE.IMAGE),
      scope: z.literal(PACKAGE_SCOPE.IMAGE),
    })
  ),
})
const inventory = z.object({
  versions: z.array(z.string()).optional(),
  items: z.array(installed),
  confirm: z.boolean(),
  scanned: z.string().optional(),
  error: z.string().optional(),
  outcome: z.enum(PACKAGE_ACTION).optional(),
  events: z
    .array(
      installed.extend({
        action: z.enum(PACKAGE_ACTION),
        project: z.string().optional(),
        session: z.string().optional(),
        at: z.string(),
        error: z.string().optional(),
      })
    )
    .default([]),
})
export type PackageEvent = z.infer<typeof inventory>["events"][number]
export type InstalledPackage = z.infer<typeof installed>
export type PackageCoordinate = z.infer<typeof coordinate>
export type PackageRequest = {
  action: PackageAction
  confirm?: boolean
  project?: string
} & Partial<PackageCoordinate>

const catalog = z.object({
  enabled: z.boolean(),
  profiles: z.array(profileSchema),
  images: z.array(z.string()),
  managed: z.array(imageGrantSchema),
  workspaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      active: z.string().optional(),
      environment: environmentSchema,
    })
  ),
})
const running = z.array(
  z.object({
    container: z.string(),
    owner: z.string(),
    purpose: z.enum(PURPOSE),
    image: z.string(),
    started: z.string(),
    cpuMilli: z.number(),
    memoryMiB: z.number(),
    offline: z.boolean(),
  })
)
export type SandboxInstances = z.infer<typeof running>
export type SandboxCatalog = z.infer<typeof catalog>
export type SandboxWorkspace = SandboxCatalog["workspaces"][number]
export type Environment = SandboxProfile["environment"]
const ok = z.object({ ok: z.literal(true) })

/** Scope all mutations to the session API. Only profile settings and public instance IDs cross this boundary. */
function mutate(
  path: string,
  body: object,
  method: "POST" | "DELETE" | "PATCH" = "POST"
) {
  return request("/sandboxes" + path, ok, undefined, {
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  })
}
export const sandboxApi = {
  /** Load the persistent settings and node image grants. */
  catalog: (signal: AbortSignal) => request("/sandboxes", catalog, signal),
  /** Read or update the selected workspace through the session API. */
  packages: (id: string, input: PackageRequest, signal?: AbortSignal) =>
    request("/sandboxes/workspaces/" + id + "/packages", inventory, signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  /** Read live Docker resource limits independently from draft configuration. */
  running: (signal: AbortSignal) =>
    request("/sandboxes/running", running, signal),
  /** Advance the displayed version, or create a new reusable profile. */
  save: (name: string, environment: Environment, profile?: SandboxProfile) =>
    mutate("/profiles", {
      name,
      environment,
      id: profile?.id,
      version: profile?.version ?? 0,
    }),
  /** Preserve saved copies while enabling or deactivating a preset. */
  toggle: (profile: SandboxProfile) =>
    mutate(
      "/profiles",
      { id: profile.id, version: profile.version, enabled: !profile.enabled },
      "PATCH"
    ),
  /** Delete the exact disabled version the user approved. */
  remove: (profile: SandboxProfile) =>
    mutate("/profiles", { id: profile.id, version: profile.version }, "DELETE"),
  /** Pin a local image and save its optional usage note. */
  register: (name: string, description: string) =>
    mutate("/images", { name, description: description || undefined }),
  /** Edit the note for the pinned revision, even if its local tag has moved. */
  describe: ({ name, digest }: ImageGrant, description: string) =>
    mutate("/images", { name, digest, description }, "PATCH"),
  /** Remove a workbench registration without deleting the Docker image. */
  revoke: ({ name, digest }: ImageGrant) =>
    mutate("/images", { name, digest }, "DELETE"),
  /** Read only the packages baked into the selected node image. */
  imagePackages: (name: string, signal: AbortSignal) =>
    request("/sandboxes/images/packages", imageInventory, signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  /** Probe in an empty, disposable sandbox. */
  probe: (environment: Environment, signal: AbortSignal) =>
    request("/sandboxes/probe", z.object({ output: z.string() }), signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(environment),
    }),
  /** Apply the workspace's saved choices on launch. */
  start: (id: string) => mutate(`/workspaces/${id}/start`, {}),
  /** Protect a replacement instance from stale confirmations. */
  stop: (id: string, container: string) =>
    mutate(`/workspaces/${id}/stop`, { container }),
}
