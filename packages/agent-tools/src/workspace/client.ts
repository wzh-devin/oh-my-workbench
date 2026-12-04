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

  /** 读取工作区内的二进制文件（图片、Office、PDF 等），返回原始字节与响应 Content-Type。 */
  async readFileBytes(
    relPath: string,
    signal?: AbortSignal,
    maxBytes = 20 * 1024 * 1024
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      throw new Error("二进制读取上限必须是正整数")
    const res = await fetch(
      `${this.baseUrl}/workspaces/${encodeURIComponent(this.rootKey)}/file/raw?path=${encodeURIComponent(relPath)}`,
      {
        method: "GET",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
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
