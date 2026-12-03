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
    relPath = "",
    signal?: AbortSignal
  ): Promise<WorkspaceFileEntry[]> {
    const query = relPath ? `?path=${encodeURIComponent(relPath)}` : ""
    const data = await this.request<{
      items?: WorkspaceFileEntry[]
    }>(
      "GET",
      `/workspaces/${encodeURIComponent(this.rootKey)}/tree${query}`,
      undefined,
      signal
    )
    return data.items ?? []
  }

  async readFile(relPath: string, signal?: AbortSignal): Promise<string> {
    const data = await this.request<{ content: string }>(
      "GET",
      `/workspaces/${encodeURIComponent(this.rootKey)}/file?path=${encodeURIComponent(relPath)}`,
      undefined,
      signal
    )
    return data.content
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
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json"
    }
    const res = await fetch(`${this.baseUrl}${pathWithQuery}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
    if (!res.ok) {
      const text = await res.text().catch(() => "")
      throw new Error(
        `workspace storage ${method} failed (${res.status}): ${text.trim() || res.statusText}`
      )
    }
    return (await res.json()) as T
  }
}
