export type SandboxEndpoint = {
  baseUrl: string
  token: string
}

export type SandboxExecConfig = {
  workspaceId: string
  rootKey: string
  sandboxBaseUrl?: string
  sandboxToken?: string
  sandboxAcquireUrl?: string
  sandboxAcquireToken?: string
  /** 通过上层传输（如 gRPC 双向流）按需向控制面申请沙箱租约。 */
  acquireSandbox?: (signal?: AbortSignal) => Promise<SandboxEndpoint>
}

export type ExecCommandOptions = {
  workDir?: string
  timeoutSeconds?: number
  maxOutputBytes?: number
  signal?: AbortSignal
  onChunk?: (chunk: string) => void
}

export type ExecCommandResult = {
  output: string
  exitCode: number
  timedOut: boolean
  cancelled: boolean
  truncated: boolean
}

/** 算力面执行器：首次执行命令时惰性申请沙箱租约，并逐帧解析 sandbox-daemon 的 NDJSON 流。 */
export class SandboxExecutor {
  private readonly cfg: SandboxExecConfig
  private endpoint?: SandboxEndpoint

  constructor(cfg: SandboxExecConfig) {
    this.cfg = cfg
    if (cfg.sandboxBaseUrl && cfg.sandboxToken) {
      this.endpoint = {
        baseUrl: cfg.sandboxBaseUrl.replace(/\/+$/, ""),
        token: cfg.sandboxToken,
      }
    }
  }

  async runCommand(
    command: string,
    opts: ExecCommandOptions = {}
  ): Promise<ExecCommandResult> {
    const endpoint = await this.ensureEndpoint(opts.signal)
    const response = await fetch(`${endpoint.baseUrl}/exec`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${endpoint.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        command,
        workDir: opts.workDir ?? "",
        timeoutSeconds: opts.timeoutSeconds ?? 60,
        maxOutputBytes: opts.maxOutputBytes ?? 256 * 1024,
      }),
      signal: opts.signal,
    })

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "")
      throw new Error(
        `sandbox exec failed (${response.status}): ${text.trim() || response.statusText}`
      )
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let output = ""
    let exitCode = -1
    let timedOut = false
    let cancelled = false
    let truncated = false

    const handleLine = (line: string) => {
      const trimmed = line.trim()
      if (!trimmed) return
      const frame = JSON.parse(trimmed) as {
        type: string
        data?: string
        exitCode?: number
        timedOut?: boolean
        cancelled?: boolean
        truncated?: boolean
      }
      if ((frame.type === "stdout" || frame.type === "stderr") && frame.data) {
        output += frame.data
        opts.onChunk?.(frame.data)
      } else if (frame.type === "exit") {
        exitCode = frame.exitCode ?? -1
        timedOut = Boolean(frame.timedOut)
        cancelled = Boolean(frame.cancelled)
        truncated = Boolean(frame.truncated)
      }
    }

    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines) handleLine(line)
      }
      buffer += decoder.decode()
      if (buffer.trim()) handleLine(buffer)
    } finally {
      reader.releaseLock()
    }

    return { output, exitCode, timedOut, cancelled, truncated }
  }

  private async ensureEndpoint(signal?: AbortSignal): Promise<SandboxEndpoint> {
    if (this.endpoint) return this.endpoint
    if (this.cfg.acquireSandbox) {
      const ep = await this.cfg.acquireSandbox(signal)
      this.endpoint = {
        baseUrl: ep.baseUrl.replace(/\/+$/, ""),
        token: ep.token,
      }
      return this.endpoint
    }
    if (!this.cfg.sandboxAcquireUrl) {
      throw new Error("当前工作区未配置可用沙箱环境")
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    }
    if (this.cfg.sandboxAcquireToken) {
      headers.Authorization = `Bearer ${this.cfg.sandboxAcquireToken}`
    }
    const res = await fetch(this.cfg.sandboxAcquireUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: this.cfg.workspaceId,
        rootKey: this.cfg.rootKey,
      }),
      signal,
    })
    if (!res.ok) {
      const text = await res.text().catch(() => "")
      throw new Error(
        `acquire sandbox failed (${res.status}): ${text.trim() || res.statusText}`
      )
    }
    const payload = (await res.json()) as { baseUrl?: string; token?: string }
    if (!payload.baseUrl || !payload.token) {
      throw new Error("acquire sandbox returned invalid endpoint")
    }
    this.endpoint = {
      baseUrl: payload.baseUrl.replace(/\/+$/, ""),
      token: payload.token,
    }
    return this.endpoint
  }
}
