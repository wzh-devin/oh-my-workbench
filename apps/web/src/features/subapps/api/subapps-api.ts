import type {
  ConfigInput,
  DeployDraft,
  Deployment,
  EventKind,
  Release,
  SubAppConfig,
  SubAppDetail,
  SubAppEvent,
  SubAppHealth,
  SubAppLogs,
  SubAppList,
} from "../model/types"

/** 请求子应用接口并解包统一响应；body 为 FormData 时按表单上传。 */
async function request<T>(
  path: string,
  options: {
    method?: "GET" | "POST"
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
  /** 应用列表与网关信息。 */
  list: (signal?: AbortSignal) => request<SubAppList>("", { signal }),

  /** 新建应用，子域名创建后不可修改。 */
  create: (input: { slug: string; name: string; summary: string }) =>
    request<SubAppDetail>("", { method: "POST", body: input }),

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
  upload: (id: string, file: File) => {
    const form = new FormData()
    form.append("file", file)
    return request<Release>(`/${id}/releases`, { method: "POST", body: form })
  },

  draft: (id: string, releaseId: string, signal?: AbortSignal) =>
    request<DeployDraft>(`/${id}/releases/${releaseId}/draft`, { signal }),

  configs: (id: string, signal?: AbortSignal) =>
    request<SubAppConfig[]>(`/${id}/configs`, { signal }),

  /** 在服务端解析 .env 文本，不保存。 */
  parseEnv: (id: string, text: string) =>
    request<{ key: string; value: string }[]>(`/${id}/env/parse`, {
      method: "POST",
      body: { text },
    }),

  testDatabase: (id: string, input: { url: string; keepCurrent: boolean }) =>
    request<{ serverVersion: string; latencyMs: number }>(
      `/${id}/database/test`,
      {
        method: "POST",
        body: input,
      }
    ),

  deployments: (id: string, signal?: AbortSignal) =>
    request<Deployment[]>(`/${id}/deployments`, { signal }),

  deploy: (id: string, releaseId: string, config: ConfigInput) =>
    request<Deployment>(`/${id}/deployments`, {
      method: "POST",
      body: { releaseId, config },
    }),

  rollback: (id: string, deploymentId: string) =>
    request<Deployment>(`/${id}/deployments/${deploymentId}/rollback`, {
      method: "POST",
    }),

  health: (id: string, signal?: AbortSignal) =>
    request<SubAppHealth>(`/${id}/health`, { signal }),

  logs: (id: string, signal?: AbortSignal) =>
    request<SubAppLogs>(`/${id}/logs`, { signal }),

  events: (id: string, kind: EventKind | "", signal?: AbortSignal) =>
    request<SubAppEvent[]>(`/${id}/events${kind ? `?kind=${kind}` : ""}`, {
      signal,
    }),

  /** 为子域名换取一次性授权地址。 */
  authorize: (app: string, returnPath: string) =>
    request<{ url: string }>(
      `/authorize?${new URLSearchParams({ app, return: returnPath })}`
    ),
}
