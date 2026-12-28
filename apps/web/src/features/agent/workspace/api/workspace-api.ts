import { z } from "zod"
import { JOB_STATUS, SERVICE_ACTION } from "@workbench/agent-tools/enums"

export const environmentSchema = z.object({
  image: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
  memoryMiB: z.number().int().optional(),
  cpuMilli: z.number().int().optional(),
  offline: z.boolean().optional(),
})
export const profileSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  enabled: z.boolean(),
  version: z.number().int().positive(),
  environment: environmentSchema,
  updatedAt: z.string(),
})
export type SandboxProfile = z.infer<typeof profileSchema>
export const imageGrantSchema = z.object({
  name: z.string(),
  digest: z.string(),
  description: z.string().optional(),
})
export type ImageGrant = z.infer<typeof imageGrantSchema>

const settingsSchema = z.object({
  profiles: z.array(profileSchema).default([]),
  version: z.number().int().positive(),
  images: z.array(z.string()).min(1),
  managed: z.array(imageGrantSchema).default([]),
  active: z.string().optional(),
  environment: environmentSchema,
})
export type SandboxSettings = z.infer<typeof settingsSchema>

const workspaceSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.string(),
  rootKey: z.string(),
  status: z.string(),
  version: z.number().int().positive(),
  isDefault: z.boolean().default(false),
  archivedAt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

const workspaceFileEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  isDir: z.boolean(),
  size: z.number(),
})

const workspaceUploadResultSchema = z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  path: z.string(),
  name: z.string(),
  size: z.number(),
  mediaType: z.string(),
})

const serviceSchema = z.object({
  jobId: z.uuid(),
  sessionId: z.string().optional(),
  serviceName: z.string().min(1),
  status: z.enum(JOB_STATUS),
  exitCode: z.number().int().nullish(),
})

const serviceLogSchema = z.object({
  cursor: z.number().int().nonnegative(),
  nextCursor: z.number().int().nonnegative(),
  logVersion: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  outputIncomplete: z.boolean(),
  frames: z.array(
    z.object({ type: z.enum(["stdout", "stderr"]), data: z.string() })
  ),
})

export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>
export type WorkspaceFileEntry = z.infer<typeof workspaceFileEntrySchema>
export type WorkspaceUploadResult = z.infer<typeof workspaceUploadResultSchema>
export type WorkspaceService = z.infer<typeof serviceSchema>
export type WorkspaceServiceAction =
  (typeof SERVICE_ACTION)[keyof typeof SERVICE_ACTION]

/** Builds the workspace-scoped path used by the named service APIs. */
const servicesPath = (workspaceId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/services`

/** Request a session-scoped Agent resource and validate its success envelope. */
export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(`/api/agent${path}`, {
    signal,
    credentials: "same-origin",
    cache: "no-store",
    ...init,
  }).catch((cause: unknown) => {
    throw new Error("无法连接工作区服务，请重试", { cause })
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const error = z.object({ message: z.string().min(1) }).safeParse(payload)
    throw new Error(
      error.success ? error.data.message : "工作区请求失败，请重试"
    )
  }
  const result = z
    .object({ code: z.literal(0), data: schema })
    .safeParse(payload)
  if (!result.success) throw new Error("工作区响应格式错误，请重试")
  return result.data.data
}

/** 工作区元数据与独立文件面（workspace-storage）前端请求封装。 */
export const workspaceApi = {
  /** Reads current node grants without acquiring a lease. */
  environment: (id: string, signal: AbortSignal) =>
    request(
      `/workspaces/${encodeURIComponent(id)}/environment`,
      settingsSchema,
      signal
    ),
  /** Saves a versioned launch profile and optionally stops the selected instance. */
  saveEnvironment: (
    id: string,
    version: number,
    environment: SandboxSettings["environment"],
    stop?: string
  ) =>
    request(
      `/workspaces/${encodeURIComponent(id)}/environment`,
      z.object({ ok: z.boolean() }),
      undefined,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version, environment, stop }),
      }
    ),

  list: async (signal?: AbortSignal, archived = false) => {
    const query = archived ? "?archived=true" : ""
    const data = await request(
      `/workspaces${query}`,
      z.object({ items: z.array(workspaceSummarySchema) }),
      signal
    )
    return data.items
  },
  create: (name: string, signal?: AbortSignal) =>
    request("/workspaces", workspaceSummarySchema, signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  rename: (id: string, name: string, version: number, signal?: AbortSignal) =>
    request(
      `/workspaces/${encodeURIComponent(id)}`,
      workspaceSummarySchema,
      signal,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, version }),
      }
    ),
  archive: (id: string, version: number, signal?: AbortSignal) =>
    request(
      `/workspaces/${encodeURIComponent(id)}/archive`,
      workspaceSummarySchema,
      signal,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      }
    ),
  restore: (id: string, version: number, signal?: AbortSignal) =>
    request(
      `/workspaces/${encodeURIComponent(id)}/restore`,
      workspaceSummarySchema,
      signal,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      }
    ),
  setDefault: (id: string, version: number) =>
    request(
      `/workspaces/${encodeURIComponent(id)}/default`,
      z.object({ ok: z.boolean() }),
      undefined,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      }
    ),
  remove: (id: string, version: number, signal?: AbortSignal) =>
    request(
      `/workspaces/${encodeURIComponent(id)}?version=${encodeURIComponent(String(version))}`,
      z.object({ ok: z.boolean() }),
      signal,
      { method: "DELETE" }
    ),
  listTree: async (id: string, path = "", signal?: AbortSignal) => {
    const query = path ? `?path=${encodeURIComponent(path)}` : ""
    const data = await request(
      `/workspaces/${encodeURIComponent(id)}/tree${query}`,
      z.object({ items: z.array(workspaceFileEntrySchema) }),
      signal
    )
    return data.items
  },
  readFile: async (id: string, path: string, signal?: AbortSignal) => {
    const data = await request(
      `/workspaces/${encodeURIComponent(id)}/file?path=${encodeURIComponent(path)}`,
      z.object({ content: z.string() }),
      signal
    )
    return data.content
  },
  rawFileUrl: (id: string, path: string) =>
    `/api/agent/workspaces/${encodeURIComponent(id)}/file/raw?path=${encodeURIComponent(path)}`,
  writeFile: (
    id: string,
    path: string,
    content: string,
    signal?: AbortSignal
  ) =>
    request(
      `/workspaces/${encodeURIComponent(id)}/file`,
      z.object({ ok: z.boolean() }),
      signal,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, content }),
      }
    ),
  uploadFile: (id: string, file: File, signal?: AbortSignal) => {
    const form = new FormData()
    form.append("file", file)
    return request(
      `/workspaces/${encodeURIComponent(id)}/upload`,
      workspaceUploadResultSchema,
      signal,
      {
        method: "POST",
        body: form,
      }
    )
  },
  listServices: async (
    id: string,
    signal?: AbortSignal,
    sessionId?: string
  ) => {
    const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ""
    const data = await request(
      `${servicesPath(id)}${query}`,
      z.object({ jobs: z.array(serviceSchema) }),
      signal
    )
    return data.jobs
  },
  serviceLog: (
    workspaceId: string,
    serviceId: string,
    position: { cursor: number; logVersion: number } | null,
    signal?: AbortSignal
  ) => {
    const query = position
      ? new URLSearchParams({
          cursor: String(position.cursor),
          logVersion: String(position.logVersion),
        })
      : new URLSearchParams({ tail: "true" })
    return request(
      `${servicesPath(workspaceId)}/${encodeURIComponent(serviceId)}?${query}`,
      serviceLogSchema,
      signal
    )
  },
  controlService: (
    workspaceId: string,
    serviceId: string,
    action: WorkspaceServiceAction
  ) =>
    request(
      `${servicesPath(workspaceId)}/${encodeURIComponent(serviceId)}/${action}`,
      serviceSchema,
      undefined,
      { method: "POST" }
    ),
}
