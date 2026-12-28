import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { JOB_ACTION, JOB_STATUS } from "../enums.ts"

type JobAction = (typeof JOB_ACTION)[keyof typeof JOB_ACTION]
type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS]
/** Older executors reject the route before a job can be created. */
class SandboxJobsUnavailableError extends Error {}

type JobPage = {
  jobId: string
  status: JobStatus
  exitCode: number | null
  frames: { type: string; data: string }[]
  nextCursor: number
  hasMore: boolean
  outputIncomplete: boolean
  logVersion?: number
}

export type SandboxEndpoint = {
  baseUrl: string
  token: string
}

export type SandboxExecConfig = {
  sessionId?: string
  runId?: string
  runSignal?: AbortSignal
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
  env?: Record<string, string>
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

/** 算力面执行器：首次执行命令时惰性申请沙箱租约，并逐帧解析 节点执行器的 NDJSON 流。 */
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

  /** Jobs are scoped by the trusted chat/run envelope, never by model arguments. */
  get supportsJobs() {
    return Boolean(this.cfg.sessionId && this.cfg.runId)
  }

  /** Passes the authenticated chat identity and decodes the executor's numeric envelope. */
  private async jobRequest<T>(
    method: string,
    path: string,
    signal?: AbortSignal,
    body?: object | string,
    install?: { ask: boolean; approved: boolean }
  ): Promise<T> {
    if (!this.cfg.sessionId || !this.cfg.runId)
      throw new Error("后台任务缺少会话标识")
    const ep = await this.ensureEndpoint(signal)
    const timeout = AbortSignal.timeout(install ? 605000 : 10000)
    const response = await fetch(ep.baseUrl + path, {
      method,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + ep.token,
        ...(install
          ? {
              "X-Install-Approved": String(install.approved),
              "X-Install-Ask": String(install.ask),
            }
          : {}),
        "Content-Type":
          typeof body === "string" ? "text/plain" : "application/json",
        "X-Session-Id": this.cfg.sessionId,
        "X-Run-Id": this.cfg.runId,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
    if (
      !response.ok &&
      response.headers.get("content-type")?.startsWith("text/plain")
    ) {
      const message = (await response.text()).trim()
      if (response.status === 404 && message === "404 page not found") {
        throw new SandboxJobsUnavailableError(
          `当前沙箱缺少 ${path.split("?")[0]} 接口（HTTP ${response.status}）。请检查节点执行器版本。`
        )
      }
      throw new Error(`沙箱任务接口返回 HTTP ${response.status}`)
    }
    const receipt = (await response.json()) as {
      code: number
      message: string
      data: T
    }
    if (!response.ok || receipt.code !== 0)
      throw new Error(
        `沙箱任务请求失败（${response.status}）：${receipt.message}`
      )
    return receipt.data
  }

  /** Reacquire before checking or installing so approval waits cannot revive a stale lease. */
  async packages(
    request: object,
    ask: boolean,
    approved: boolean,
    signal?: AbortSignal
  ) {
    await this.ensureEndpoint(signal, true)
    const result = await this.jobRequest<{
      items: { name: string; manager: string; scope: string; version: string }[]
      versions?: string[]
      outcome?: string
      needsApproval?: boolean
      error?: string
    }>("POST", "/packages", signal, request, { ask, approved })
    if (result.error) throw new Error(result.error)
    return result
  }

  /** Replays a caller-owned log page or manages an existing job without starting another command. */
  async job(
    params: {
      action: JobAction
      input?: string
      jobId?: string
      cursor?: number
      maxBytes?: number
      logVersion?: number
    },
    signal?: AbortSignal
  ) {
    await this.ensureEndpoint(signal, true)
    if (params.action === JOB_ACTION.LIST)
      return this.jobRequest("GET", "/jobs", signal)
    if (
      !params.jobId ||
      !/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(params.jobId)
    )
      throw new Error("无效的 jobId")
    const path = "/jobs/" + params.jobId
    if (params.action === JOB_ACTION.INPUT) {
      if (!params.input || Buffer.byteLength(params.input) > 65536)
        throw new Error("任务输入需要 1 到 65536 字节")
      return this.jobRequest("POST", path + "/stdin", signal, params.input)
    }
    if (params.action === JOB_ACTION.STOP)
      return this.jobRequest("DELETE", path, signal)
    const query = new URLSearchParams({
      cursor: String(params.cursor ?? 0),
      maxBytes: String(params.maxBytes ?? 8192),
    })
    if (params.logVersion !== undefined)
      query.set("logVersion", String(params.logVersion))
    return this.jobRequest<JobPage>("GET", path + "?" + query, signal)
  }

  /** Starts once, streams available frames until yield/completion and returns a bounded preview plus a replay cursor. */
  async runJob(
    command: string,
    opts: ExecCommandOptions & {
      yieldTimeMs?: number
      serviceName?: string
      interactive?: boolean
      terminal?: boolean
    }
  ) {
    const jobId = randomUUID()
    const stop = () => {
      void this.jobRequest(
        "DELETE",
        "/jobs/" + jobId,
        AbortSignal.timeout(5000)
      ).catch(() => {})
    }
    const runSignal = this.cfg.runSignal
    const signal = opts.signal
    signal?.throwIfAborted()
    runSignal?.throwIfAborted()
    // Await the launch receipt so an abort racing the POST cannot stop an as-yet unregistered ID.
    await this.ensureEndpoint(signal, true)
    signal?.throwIfAborted()
    runSignal?.throwIfAborted()
    try {
      await this.jobRequest(
        "POST",
        opts.serviceName ? "/services" : "/jobs",
        AbortSignal.timeout(10000),
        {
          command,
          jobId,
          interactive: opts.interactive,
          terminal: opts.terminal,
          env: opts.env,
          workDir: opts.workDir,
          ...(opts.serviceName
            ? { serviceName: opts.serviceName }
            : { timeoutSeconds: opts.timeoutSeconds ?? 60 }),
        }
      )
    } catch (cause) {
      if (cause instanceof SandboxJobsUnavailableError) throw cause
      if (signal?.aborted || runSignal?.aborted) stop()
      throw new Error(
        `启动回执未确认（jobId=${jobId}），请先查询任务。 ${cause instanceof Error ? cause.message : ""}`,
        { cause }
      )
    }
    let detached = false
    runSignal?.addEventListener("abort", stop, { once: true })
    try {
      runSignal?.throwIfAborted()
      const deadline =
        opts.yieldTimeMs === undefined
          ? Infinity
          : performance.now() + opts.yieldTimeMs
      let cursor = 0,
        bytes = 0
      let head = Buffer.alloc(0),
        tail = Buffer.alloc(0)
      for (;;) {
        signal?.throwIfAborted()
        const page = await this.jobRequest<JobPage>(
          "GET",
          `/jobs/${jobId}?cursor=${cursor}&maxBytes=8192`,
          signal
        )
        cursor = page.nextCursor
        if (page.frames.length)
          opts.onChunk?.(page.frames.map((frame) => frame.data).join(""))
        for (const frame of page.frames) {
          const data = Buffer.from(frame.data)
          bytes += data.length
          const first = Math.min(data.length, 4096 - head.length)
          head = Buffer.concat([head, data.subarray(0, first)])
          tail = Buffer.concat([tail, data.subarray(first)]).subarray(-4096)
        }
        if (
          (opts.serviceName || opts.interactive || opts.terminal
            ? page.status !== JOB_STATUS.STARTING
            : page.status !== JOB_STATUS.RUNNING && !page.hasMore) ||
          performance.now() >= deadline
        ) {
          detached =
            page.status === JOB_STATUS.RUNNING ||
            page.status === JOB_STATUS.PAUSED ||
            page.status === JOB_STATUS.STARTING
          const output =
            bytes > 8192
              ? head.toString() + "\n…\n" + tail.toString()
              : Buffer.concat([head, tail]).toString()
          return {
            jobId,
            status: page.status,
            exitCode: page.exitCode,
            output,
            nextCursor: cursor,
            hasMore: page.hasMore,
            previewTruncated: bytes > 8192,
            outputIncomplete: page.outputIncomplete,
            logVersion: page.logVersion,
          }
        }
        if (!page.hasMore)
          await delay(
            Math.min(150, Math.max(1, deadline - performance.now())),
            undefined,
            { signal }
          )
      }
    } catch (error) {
      if (signal?.aborted || runSignal?.aborted)
        await this.jobRequest(
          "DELETE",
          "/jobs/" + jobId,
          AbortSignal.timeout(5000)
        ).catch(() => {})
      if (signal?.aborted || runSignal?.aborted) throw error
      detached = true
      throw new Error(
        `读取命令状态失败，可用 job 查询 ${jobId}。 ${error instanceof Error ? error.message : ""}`,
        { cause: error }
      )
    } finally {
      // Explicit services belong to the workspace once the launch has been acknowledged.
      if (!detached || opts.serviceName)
        runSignal?.removeEventListener("abort", stop)
    }
  }

  /** Runs the original foreground NDJSON protocol for callers without a session binding. */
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
        env: opts.env,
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

  /** Refresh dynamic leases for top-level job actions, then reuse the endpoint for log polling. */
  private async ensureEndpoint(
    signal?: AbortSignal,
    refresh = false
  ): Promise<SandboxEndpoint> {
    if (
      this.endpoint &&
      (!refresh ||
        this.cfg.sandboxBaseUrl ||
        (!this.cfg.acquireSandbox && !this.cfg.sandboxAcquireUrl))
    )
      return this.endpoint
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
