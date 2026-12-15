import { z } from "zod"

const id = z.string().regex(/^[1-9]\d*$/)
const version = z.number().int().positive()
const diagnostic = z.object({
  level: z.string(),
  message: z.string(),
  path: z.string().optional(),
})
const origin = z.object({
  format: z.string(),
  repo: z.string().optional(),
  ref: z.string().optional(),
  commit: z.string().optional(),
  path: z.string().optional(),
  upload: z.string().optional(),
})
const source = z.object({
  id,
  format: z.string(),
  repo: z.string(),
  ref: z.string(),
  commit: z.string(),
  title: z.string(),
  entries: z.number().int(),
  syncedAt: z.string().nullable(),
  lastError: z.string(),
  version,
})
const catalogItem = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string().optional(),
  version: z.string().optional(),
  components: z.array(z.enum(["skill", "mcp"])).optional(),
  repo: z.string(),
  category: z.string().optional(),
  status: z.string(),
  reason: z.string().optional(),
  sourceId: id,
  sourceTitle: z.string(),
  installId: id.optional(),
})
const catalog = z.object({
  items: z.array(catalogItem),
  skills: z.number().int(),
  mcp: z.number().int(),
  pending: z.number().int(),
})
const component = z.object({
  key: z.string(),
  kind: z.enum(["skill", "mcp"]),
  name: z.string(),
  description: z.string().optional(),
  status: z.string(),
  reason: z.string().optional(),
  host: z.string().optional(),
  auth: z.string().optional(),
  requiresMcp: z.array(z.string()).optional(),
  selected: z.boolean(),
  change: z.string().optional(),
})
const preview = z.object({
  previewId: z.string().min(1),
  expiresAt: z.string(),
  kind: z.string(),
  name: z.string(),
  title: z.string(),
  description: z.string().optional(),
  version: z.string(),
  digest: z.string().optional(),
  origin,
  files: z.number().int(),
  components: z.array(component),
  diagnostics: z.array(diagnostic),
  installId: id.optional(),
  currentVersion: z.string().optional(),
  contentChanged: z.boolean(),
  installable: z.boolean(),
})
const grant = z.enum(["", "read", "sensitive"])
const tool = z.object({
  name: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  readOnlyHint: z.boolean(),
  grant,
  changed: z.boolean(),
})
const connection = z.object({
  id,
  version,
  url: z.string(),
  auth: z.string(),
  hasCredential: z.boolean(),
  status: z.enum(["untested", "ready", "failed"]),
  lastError: z.string().optional(),
  checkedAt: z.string().nullable(),
  tools: z.array(tool),
})
const install = z.object({
  id,
  kind: z.enum(["package", "local_skill", "connection"]),
  entry: z.string(),
  title: z.string(),
  description: z.string().optional(),
  sourceId: id.optional(),
  enabled: z.boolean(),
  version,
  release: z.string(),
  digest: z.string(),
  path: z.string(),
  origin,
  previousRelease: z.string().optional(),
  availability: z.enum(["disabled", "available", "partial", "needs_setup"]),
  skills: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      description: z.string(),
      status: z.string(),
      reason: z.string().optional(),
      enabled: z.boolean(),
      available: z.boolean(),
      resources: z.number().int(),
      dir: z.string(),
    })
  ),
  servers: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      url: z.string().optional(),
      auth: z.string(),
      status: z.string(),
      reason: z.string().optional(),
      enabled: z.boolean(),
      available: z.boolean(),
      connection: connection.optional(),
    })
  ),
  diagnostics: z.array(diagnostic),
  updatedAt: z.string(),
})
const localSkill = z.object({
  name: z.string(),
  path: z.string(),
  installId: id.optional(),
})
const skillContent = z.object({
  name: z.string(),
  body: z.string(),
  resources: z.array(z.string()),
})
const ok = z.object({ ok: z.literal(true) })

export type PluginSource = z.infer<typeof source>
export type PluginCatalog = z.infer<typeof catalog>
export type PluginCatalogItem = z.infer<typeof catalogItem>
export type PluginPreview = z.infer<typeof preview>
export type PluginInstall = z.infer<typeof install>
export type PluginConnection = z.infer<typeof connection>
export type PluginGrant = z.infer<typeof grant>
export type LocalSkill = z.infer<typeof localSkill>
export type SkillContent = z.infer<typeof skillContent>
export type PreviewInput =
  | { sourceId: string; entry: string }
  | { mcp: { name: string; url: string; auth: "none" | "bearer" } }
  | { mcpConfig: string }
  | { installId: string }
export type CredentialInput =
  { action: "keep" } | { action: "clear" } | { action: "set"; value: string }

/** 插件接口统一走 /api/agent，校验信封并把服务端给出的中文错误原样呈现。 */
async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  body?: unknown
): Promise<T> {
  const init: RequestInit = {
    method: body === undefined ? "GET" : "POST",
    signal,
    credentials: "same-origin",
    cache: "no-store",
  }
  if (body instanceof FormData) init.body = body
  else if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" }
    init.body = JSON.stringify(body)
  }
  const response = await fetch(`/api/agent${path}`, init).catch(
    (error: unknown) => {
      if (signal.aborted) throw error
      throw new Error("连接插件服务失败，请重试", { cause: error })
    }
  )
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const error = z
      .object({ message: z.string().min(1).max(300) })
      .safeParse(payload)
    throw new Error(
      error.success
        ? error.data.message
        : response.status === 403
          ? "仅管理员可管理插件"
          : "插件服务暂不可用，请重试"
    )
  }
  const parsed = z
    .object({ code: z.literal(0), data: schema })
    .safeParse(payload)
  if (!parsed.success) throw new Error("插件响应格式错误，请重试")
  return parsed.data.data
}

const path = (value: string) => encodeURIComponent(value)

export const pluginApi = {
  sources: (signal: AbortSignal) =>
    request("/plugins/sources", z.array(source), signal),
  /** Add a GitHub address: the server registers a marketplace root as a source and stages anything else for install. */
  addFromGitHub: (signal: AbortSignal, url: string, ref?: string) =>
    request(
      "/plugins/github",
      z.union([z.object({ source }).strict(), z.object({ preview }).strict()]),
      signal,
      { url, ...(ref ? { ref } : {}) }
    ),
  refreshSource: (signal: AbortSignal, sourceId: string) =>
    request(`/plugins/sources/${path(sourceId)}/refresh`, source, signal, {}),
  removeSource: (signal: AbortSignal, sourceId: string) =>
    request(`/plugins/sources/${path(sourceId)}/remove`, ok, signal, {}),
  catalog: (
    signal: AbortSignal,
    filter: { q?: string; type?: "skill" | "mcp"; sourceId?: string }
  ) => {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(filter))
      if (value) query.set(key, value)
    return request(`/plugins/catalog?${query}`, catalog, signal)
  },
  preview: (signal: AbortSignal, input: PreviewInput) =>
    request("/plugins/previews", preview, signal, input),
  previewUpload: (signal: AbortSignal, file: File) => {
    const form = new FormData()
    form.set("file", file)
    return request("/plugins/previews/upload", preview, signal, form)
  },
  discardPreview: (signal: AbortSignal, previewId: string) =>
    request(`/plugins/previews/${path(previewId)}/discard`, ok, signal, {}),
  install: (signal: AbortSignal, previewId: string, components: string[]) =>
    request("/plugins/installs", install, signal, { previewId, components }),
  installs: (signal: AbortSignal) =>
    request("/plugins/installs", z.array(install), signal),
  configure: (
    signal: AbortSignal,
    item: PluginInstall,
    change: { enabled?: boolean; components?: Record<string, boolean> }
  ) =>
    request(`/plugins/installs/${path(item.id)}/configure`, install, signal, {
      version: item.version,
      ...change,
    }),
  rollback: (signal: AbortSignal, item: PluginInstall) =>
    request(`/plugins/installs/${path(item.id)}/rollback`, install, signal, {
      version: item.version,
    }),
  remove: (signal: AbortSignal, item: PluginInstall) =>
    request(`/plugins/installs/${path(item.id)}/remove`, ok, signal, {
      version: item.version,
    }),
  reload: (signal: AbortSignal, item: PluginInstall) =>
    request(
      `/plugins/installs/${path(item.id)}/reload`,
      z.object({ changed: z.boolean(), install }),
      signal,
      { version: item.version }
    ),
  fork: (
    signal: AbortSignal,
    item: PluginInstall,
    skill: string,
    name: string
  ) =>
    request(`/plugins/installs/${path(item.id)}/fork`, install, signal, {
      skill,
      name,
    }),
  skillContent: (signal: AbortSignal, installId: string, name: string) =>
    request(
      `/plugins/installs/${path(installId)}/skill?name=${path(name)}`,
      skillContent,
      signal
    ),
  localSkills: (signal: AbortSignal) =>
    request("/plugins/skills", z.array(localSkill), signal),
  importSkill: (signal: AbortSignal, name: string) =>
    request("/plugins/skills/import", install, signal, { name }),
  deleteSkill: (signal: AbortSignal, name: string) =>
    request("/plugins/skills/delete", ok, signal, { name }),
  configureConnection: (
    signal: AbortSignal,
    item: PluginConnection,
    credential: CredentialInput,
    url?: string
  ) =>
    request(
      `/plugins/connections/${path(item.id)}/configure`,
      install,
      signal,
      {
        version: item.version,
        credential,
        ...(url ? { url } : {}),
      }
    ),
  testConnection: (signal: AbortSignal, item: PluginConnection) =>
    request(`/plugins/connections/${path(item.id)}/test`, install, signal, {}),
  grant: (
    signal: AbortSignal,
    item: PluginConnection,
    tools: Record<string, PluginGrant>
  ) =>
    request(`/plugins/connections/${path(item.id)}/grant`, install, signal, {
      version: item.version,
      tools,
    }),
  disconnect: (signal: AbortSignal, item: PluginConnection) =>
    request(
      `/plugins/connections/${path(item.id)}/disconnect`,
      install,
      signal,
      { version: item.version }
    ),
}
