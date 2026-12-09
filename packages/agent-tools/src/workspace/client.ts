import type { READ_KIND, SEARCH_OUTPUT } from "../enums.ts"

export type WorkspaceStorageConfig = {
  rootKey: string
  storageBaseUrl: string
  storageToken: string
}

export type WorkspaceFileEntry = {
  name: string
  path: string
  isDir: boolean
  size: number
}

export type WorkspaceDeleteParams = {
  paths: string[]
  recursive?: boolean
}

export type WorkspaceDeleteResult = {
  path: string
  code: number
  message: string
}

export type WorkspaceReadParams = {
  path: string
  startLine?: number
  maxLines?: number
  pageBytes?: number
  limit?: number
  cursor?: string
}
type Pagination<P> = { hasMore: boolean; next: P | null }
export type WorkspaceReadResult = { path: string; version: string } & (
  | {
      kind: typeof READ_KIND.TEXT
      content: string
      startLine: number
      endLine: number
      offset: number
      endOffset: number
      pagination: Pagination<WorkspaceReadParams>
    }
  | {
      kind: typeof READ_KIND.DIRECTORY
      items: WorkspaceFileEntry[]
      pagination: Pagination<WorkspaceReadParams>
    }
  | { kind: typeof READ_KIND.DOCUMENT }
)
export type WorkspaceImageResult = {
  path: string
  version: string
  mimeType: string
  width: number
  height: number
  data: string
}
export type WorkspaceSearchParams = {
  path?: string
  glob?: string
  query?: string
  regex?: boolean
  output?: (typeof SEARCH_OUTPUT)[keyof typeof SEARCH_OUTPUT]
  contextLines?: number
  includeIgnored?: boolean
  limit?: number
  pageBytes?: number
  cursor?: string
}
export type WorkspaceSearchResult = {
  items: {
    path: string
    startLine?: number
    matchLine?: number
    endLine?: number
    text?: string
    omitted?: boolean
    count?: number
  }[]
  incomplete: boolean
  consistency: "best_effort"
  pagination: Pagination<WorkspaceSearchParams>
}
export type WorkspacePatchResult = {
  complete: boolean
  results: {
    path: string
    action: string
    destination?: string
    destinationCreated?: boolean
    applied: boolean
    code: number
    message: string
  }[]
}

/** Preserves the numeric storage error code for callers handling conflicts and expired cursors. */
export class WorkspaceStorageError extends Error {
  /** Captures the HTTP status separately from the storage protocol code. */
  constructor(status: number, code: number, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
  readonly status: number
  readonly code: number
}

/** 独立文件面客户端：所有目录与文件操作直连 workspace-storage，全程不拉起沙箱容器。 */
export class WorkspaceStorageClient {
  private readonly rootKey: string
  private readonly baseUrl: string
  private readonly token: string

  constructor(cfg: WorkspaceStorageConfig) {
    this.rootKey = cfg.rootKey
    this.baseUrl = cfg.storageBaseUrl.replace(/\/+$/, "")
    this.token = cfg.storageToken
  }

  /** 读取工作区内的二进制文件（图片、Office、PDF 等），返回原始字节与响应 Content-Type。 */
  async readFileBytes(
    relPath: string,
    signal?: AbortSignal,
    maxBytes = 20 * 1024 * 1024,
    version?: string
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      throw new Error("二进制读取上限必须是正整数")
    const res = await this.fetch(
      `/workspaces/${encodeURIComponent(this.rootKey)}/file/raw?${new URLSearchParams({ path: relPath, ...(version ? { version } : {}) })}`,
      {
        method: "GET",
        signal,
      }
    )
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`workspace storage GET raw failed (${res.status})`)
    }
    if (Number(res.headers.get("content-length")) > maxBytes) {
      await res.body?.cancel()
      throw new Error(`文件超过 ${maxBytes} 字节读取上限，未返回部分内容`)
    }
    const reader = res.body?.getReader()
    if (!reader) throw new Error("文件服务未返回响应流")
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        signal?.throwIfAborted()
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxBytes)
          throw new Error(`文件超过 ${maxBytes} 字节读取上限，未返回部分内容`)
        chunks.push(value)
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
    return {
      bytes: Buffer.concat(chunks, size),
      contentType:
        res.headers.get("content-type") ?? "application/octet-stream",
    }
  }

  /** Reads rooted metadata and one directory or UTF-8 page from storage. */
  inspect(params: WorkspaceReadParams, signal?: AbortSignal) {
    return this.request<WorkspaceReadResult>(
      "POST",
      `/workspaces/${encodeURIComponent(this.rootKey)}/read`,
      params,
      signal
    )
  }

  /** Reads a bounded PNG or JPEG as checked by the workspace storage service. */
  readImage(path: string, signal?: AbortSignal) {
    return this.request<WorkspaceImageResult>(
      "GET",
      `/workspaces/${encodeURIComponent(this.rootKey)}/image?${new URLSearchParams({ path })}`,
      undefined,
      signal
    )
  }

  /** Searches the workspace through the storage service without allocating a sandbox. */
  search(params: WorkspaceSearchParams, signal?: AbortSignal) {
    return this.request<WorkspaceSearchResult>(
      "POST",
      `/workspaces/${encodeURIComponent(this.rootKey)}/search`,
      params,
      signal
    )
  }

  /** Submits the approved patch and preserves receipts if publication stops partway. */
  applyPatch(
    params: { patch: string; versions?: { path: string; version: string }[] },
    signal?: AbortSignal
  ) {
    return this.request<WorkspacePatchResult>(
      "POST",
      `/workspaces/${encodeURIComponent(this.rootKey)}/patch`,
      params,
      signal
    )
  }

  async writeFile(
    relPath: string,
    content: string,
    signal?: AbortSignal
  ): Promise<void> {
    await this.request(
      "PUT",
      `/workspaces/${encodeURIComponent(this.rootKey)}/file`,
      { path: relPath, content },
      signal
    )
  }

  private async request<T = unknown>(
    method: string,
    pathWithQuery: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<T> {
    const res = await this.fetch(pathWithQuery, {
      method,
      headers:
        body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
    const response = (await res.json()) as {
      code: number
      message: string
      data: T | null
    }
    if (
      !res.ok ||
      response.code !== 0 ||
      response.data === null ||
      response.data === undefined
    ) {
      throw new WorkspaceStorageError(
        res.status,
        response.code ?? res.status,
        `workspace storage ${method} failed (${response.code ?? res.status}): ${response.message || res.statusText}`
      )
    }
    return response.data
  }

  /** JSON 与原始文件共用鉴权和连接诊断；取消原样传播，不自动重试。 */
  private async fetch(
    pathWithQuery: string,
    init: RequestInit
  ): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set("Authorization", `Bearer ${this.token}`)
    try {
      return await fetch(`${this.baseUrl}${pathWithQuery}`, {
        ...init,
        headers,
        redirect: "error",
      })
    } catch (error) {
      init.signal?.throwIfAborted()
      const cause = error instanceof Error ? error.cause : undefined
      const code =
        cause instanceof Error &&
        "code" in cause &&
        typeof cause.code === "string"
          ? cause.code
          : undefined
      throw new Error(
        `文件服务请求失败${code ? `（${code}）` : ""}：请检查 workspace-storage 是否启动，以及 WORKSPACE_STORAGE_URL 是否可达。`,
        { cause: error }
      )
    }
  }

  /** 删除接口返回统一响应体；网络异常不自动重试。 */
  async deleteFile(
    params: WorkspaceDeleteParams,
    signal?: AbortSignal
  ): Promise<WorkspaceDeleteResult[]> {
    try {
      const response = await this.request<{ results: WorkspaceDeleteResult[] }>(
        "DELETE",
        `/workspaces/${encodeURIComponent(this.rootKey)}/delete`,
        params,
        signal
      )

      return response.results
    } catch (error) {
      signal?.throwIfAborted()

      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `删除操作未确认完成，请先检查文件状态，不要直接重试。${message}`,
        { cause: error }
      )
    }
  }
}
