import {
  appListSchema,
  containerBuildSchema,
  runtimeLogsSchema,
  monitorSchema,
  marketSchema,
  catalogSchema,
  installationSchema,
} from "../model/types"
import type {
  BuildDraft,
  ContainerSource,
  AppMonitor,
  AppProject,
  ConfigInput,
  DeployDraft,
  Deployment,
  EventKind,
  Release,
  SubAppConfig,
  SubAppDetail,
  SubAppEvent,
  SubAppHealth,
  SubAppList,
} from "../model/types"

/** 请求子应用接口并解包统一响应；body 为 FormData 时按表单上传。 */
async function request<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT"
    body?: unknown
    signal?: AbortSignal
  } = {}
): Promise<T> {
  const { method = "GET", body, signal } = options
  const isForm = body instanceof FormData
  const response = await fetch(`/api/sub-apps${path}`, {
    method,
    signal,
    credentials: "same-origin",
    cache: "no-store",
    headers:
      body === undefined || isForm
        ? undefined
        : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  }).catch((cause: unknown) => {
    throw new Error("无法连接子应用服务，请重试", { cause })
  })
  const result: unknown = await response.json().catch(() => null)
  if (
    !response.ok ||
    !result ||
    typeof result !== "object" ||
    !("code" in result) ||
    result.code !== 0 ||
    !("data" in result)
  ) {
    const message =
      result &&
      typeof result === "object" &&
      "message" in result &&
      typeof result.message === "string"
        ? result.message
        : "请求失败，请重试"
    throw new Error(message)
  }
  return result.data as T
}

export const subAppsApi = {
  /** 保存来源，不连接远端或触发构建。 */
  saveSource: (id: string, version: number, source: ContainerSource) =>
    request<{ ok: boolean }>(`/${id}/source`, {
      method: "PUT",
      body: { version, source },
    }),
  /** 解析分支、镜像或本地目录，结果用于锁定候选版本。 */
  checkSource: (id: string, version: number) =>
    request<{ revision: string }>(`/${id}/source/check`, {
      method: "POST",
      body: { version },
    }),
  /** 读取目标版本的运行声明，不创建构建任务。 */
  buildDraft: (id: string, version: number) =>
    request<BuildDraft>(`/${id}/source/draft`, {
      method: "POST",
      body: { version },
    }),
  /** 仅在提交完整部署配置时请求上线。 */
  startContainerBuild: async (
    id: string,
    version: number,
    revision: string,
    releaseVersion: string,
    reviewed?: { baseId: string; config: ConfigInput }
  ) => {
    const result = containerBuildSchema.safeParse(
      await request<unknown>(`/${id}/source/build`, {
        method: "POST",
        body: {
          version,
          revision,
          releaseVersion,
          publish: !!reviewed,
          reviewed,
        },
      })
    )
    if (!result.success) throw new Error("无法读取任务状态，请刷新确认构建记录")
    return result.data
  },
  /** 读取后台任务，刷新页面不会重新提交。 */
  builds: async (id: string, signal: AbortSignal) => {
    const result = containerBuildSchema
      .array()
      .safeParse(await request<unknown>(`/${id}/source/builds`, { signal }))
    if (!result.success) throw new Error("构建记录不完整，请刷新重试")
    return result.data
  },
  /** Read external offers independently from installed applications. */
  catalog: async (signal: AbortSignal) =>
    catalogSchema.parse(await request<unknown>("/catalog", { signal })),
  /** Register a bundled release without providing credentials or launching a container. */
  prepareSystem: async (id: string, releaseVersion?: string) =>
    installationSchema.parse(
      await request<unknown>("/market/" + id + "/prepare", {
        method: "POST",
        body: releaseVersion ? { releaseVersion } : undefined,
      })
    ),
  /** Confirm the selected digest without sending an artifact URL. */
  install: async (id: string, digest: string) =>
    installationSchema.parse(
      await request<unknown>("/catalog/" + id + "/install", {
        method: "POST",
        body: { digest },
      })
    ),
  /** Submit either a configuration or a previously live deployment. */
  publish: (
    id: string,
    target: { configId: string } | { rollbackOf: string }
  ) =>
    request<Deployment>("/" + id + "/deployments", {
      method: "POST",
      body: target,
    }),
  /** Read the complete catalog, including disabled entries. */
  market: async (signal: AbortSignal) =>
    marketSchema.parse(await request<unknown>("/market", { signal })),
  /** Submit a desired state so repeated requests cannot invert a newer result. */
  setEnabled: async (id: string, enabled: boolean) =>
    marketSchema.parse(
      await request<unknown>("/market/" + id, {
        method: "POST",
        body: { enabled },
      })
    ),
  /** 应用列表与网关信息。 */
  list: async (signal?: AbortSignal): Promise<SubAppList> =>
    appListSchema.parse(await request<unknown>("", { signal })),

  /** 每个应用必须有完整的 24 个小时，空时段由服务端以零次检查表示。 */
  monitor: async (signal: AbortSignal): Promise<AppMonitor> => {
    const snapshot = monitorSchema.safeParse(
      await request<unknown>("/monitor", { signal })
    )
    if (!snapshot.success) throw new Error("应用监控数据不完整，请刷新重试")
    return snapshot.data
  },

  /** 新建应用，子域名创建后不可修改。 */
  create: (input: {
    slug: string
    name: string
    summary: string
    template?: string
    workspaceId?: string
  }) => request<SubAppDetail>("", { method: "POST", body: input }),

  /** Save the reviewed source and profile separately from production configuration. */
  saveProject: (id: string, version: number, project: AppProject) =>
    request<{ ok: true }>(`/${id}/project`, {
      method: "POST",
      body: { version, project },
    }),

  /** Decode complete NDJSON frames, including when a UTF-8 sequence crosses a network chunk. */
  build: async (
    id: string,
    version: number,
    releaseVersion: string,
    signal: AbortSignal,
    log: (text: string) => void
  ): Promise<Release> => {
    const res = await fetch(`/api/sub-apps/${id}/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version, releaseVersion }),
      signal,
    })
    if (!res.ok || !res.body) throw new Error("构建请求失败，请重试")
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let pending = ""
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) throw new Error("构建连接中断，请在版本控制中核对结果")
        const lines = (pending + value).split("\n")
        pending = lines.pop()!
        for (const line of lines) {
          const frame = JSON.parse(line)
          if (frame.type === "error") throw new Error(frame.data)
          if (frame.type === "release" && frame.release?.id)
            return frame.release
          if (typeof frame.data !== "string")
            throw new Error("无法读取构建日志")
          log(frame.type === "step" ? `\n› ${frame.data}` : frame.data)
        }
      }
    } finally {
      reader.releaseLock()
    }
  },

  get: (id: string, signal?: AbortSignal) =>
    request<SubAppDetail>(`/${id}`, { signal }),

  update: (
    id: string,
    input: { name: string; summary: string; version: number }
  ) => request<SubAppDetail>(`/${id}/update`, { method: "POST", body: input }),

  setStopped: (id: string, stopped: boolean) =>
    request<SubAppDetail>(`/${id}/${stopped ? "stop" : "start"}`, {
      method: "POST",
    }),

  remove: (id: string) =>
    request<{ ok: true }>(`/${id}/delete`, { method: "POST" }),

  releases: (id: string, signal?: AbortSignal) =>
    request<Release[]>(`/${id}/releases`, { signal }),

  /** 上传 .zip 或 .tar.gz；内容相同的包返回已有 release。 */
  upload: (id: string, file: File, releaseVersion: string) => {
    const form = new FormData()
    form.append("file", file)
    form.append("releaseVersion", releaseVersion)
    return request<Release>(`/${id}/releases`, { method: "POST", body: form })
  },

  draft: (id: string, releaseId: string, signal?: AbortSignal) =>
    request<DeployDraft>(`/${id}/releases/${releaseId}/draft`, { signal }),

  configs: (id: string, signal?: AbortSignal) =>
    request<SubAppConfig[]>(`/${id}/configs`, { signal }),

  /** 保存指定制品的配置，冲突时由用户重新读取最新版本。 */
  saveConfig: (
    id: string,
    releaseId: string,
    baseId: string,
    config: ConfigInput
  ) =>
    request<SubAppConfig>("/" + id + "/configs", {
      method: "POST",
      body: { releaseId, baseId, config },
    }),

  /** 对已核对的线上配置直接应用权限，不改变运行中的实例。 */
  applyPermissions: (
    id: string,
    deploymentId: string,
    baseId: string,
    scopes: string[]
  ) =>
    request<SubAppConfig>(`/${id}/permissions`, {
      method: "PUT",
      body: { deploymentId, baseId, scopes },
    }),

  deployments: (id: string, signal?: AbortSignal) =>
    request<Deployment[]>(`/${id}/deployments`, { signal }),

  health: (id: string, signal?: AbortSignal) =>
    request<SubAppHealth>(`/${id}/health`, { signal }),

  /** 读取当前运行实例的输出快照，校验后再与平台记录合并。 */
  logs: async (id: string, signal?: AbortSignal) => {
    const result = runtimeLogsSchema.safeParse(
      await request<unknown>(`/${id}/logs`, { signal })
    )
    if (!result.success) throw new Error("应用日志格式异常")
    return result.data
  },

  events: (id: string, kind: EventKind | "", signal?: AbortSignal) =>
    request<SubAppEvent[]>(`/${id}/events${kind ? `?kind=${kind}` : ""}`, {
      signal,
    }),

  /** 仅接受目标应用子域的授权地址，避免把工作台自身加载进可执行脚本的框架。 */
  authorize: async (
    app: string,
    returnPath: string,
    installation: string | null,
    signal?: AbortSignal
  ) => {
    const result = await request<{ url: string }>(
      `/authorize?${new URLSearchParams({ app, return: returnPath, ...(installation ? { installation } : {}) })}`,
      { signal }
    )
    const target = new URL(result.url)
    if (
      !["https:", "http:"].includes(target.protocol) ||
      target.origin === window.location.origin ||
      !target.hostname.startsWith(app + ".")
    )
      throw new Error("应用授权地址无效")
    return result
  },
}
