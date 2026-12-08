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

export type WorkspacePageParams = {
  path?: string
  offset?: number
  limit?: number
  version?: string
}

export type WorkspaceDirectoryPage = {
  items: WorkspaceFileEntry[]
  nextOffset: number
  hasMore: boolean
  version: string
}

export type WorkspaceFilePage = {
  content: string
  offset: number
  nextOffset: number
  hasMore: boolean
  version: string
}

export type WorkspaceEditParams = {
  path: string
  oldText: string
  newText: string
  version: string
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

  async listFiles(
    params: WorkspacePageParams = {},
    signal?: AbortSignal
  ): Promise<WorkspaceDirectoryPage> {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value))
    }
    return this.request<WorkspaceDirectoryPage>(
      "GET",
      `/workspaces/${encodeURIComponent(this.rootKey)}/tree/page?${query}`,
      undefined,
      signal
    )
  }

  async readFile(
    params: WorkspacePageParams & { path: string },
    signal?: AbortSignal
  ): Promise<WorkspaceFilePage> {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value))
    }
    return this.request<WorkspaceFilePage>(
      "GET",
      `/workspaces/${encodeURIComponent(this.rootKey)}/file/page?${query}`,
      undefined,
      signal
    )
  }

  /** 读取工作区内的二进制文件（图片、Office、PDF 等），返回原始字节与响应 Content-Type。 */
  async readFileBytes(
    relPath: string,
    signal?: AbortSignal,
    maxBytes = 20 * 1024 * 1024
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      throw new Error("二进制读取上限必须是正整数")
    const res = await this.fetch(
      `/workspaces/${encodeURIComponent(this.rootKey)}/file/raw?path=${encodeURIComponent(relPath)}`,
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
      throw new Error(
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

  /** 版本来自 read_file；仅上传替换片段，不自动重试写操作。 */
  async editFile(
    params: WorkspaceEditParams,
    signal?: AbortSignal
  ): Promise<{ path: string; version: string }> {
    return this.request(
      "PATCH",
      `/workspaces/${encodeURIComponent(this.rootKey)}/file`,
      params,
      signal
    )
  }
}
