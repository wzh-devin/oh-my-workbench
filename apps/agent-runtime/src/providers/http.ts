import axios, { AxiosError } from "axios"
import type { Readable } from "node:stream"

const messages = {
  HTTP_STATUS: "HTTP 请求返回非成功状态",
  INVALID_RESPONSE: "HTTP 响应格式无效",
  RESPONSE_TOO_LARGE: "HTTP 响应超过大小限制",
  NETWORK_ERROR: "无法完成 HTTP 网络请求",
} as const

export type HttpErrorCode = keyof typeof messages

export class HttpError extends Error {
  readonly code: HttpErrorCode
  readonly status?: number

  constructor(code: HttpErrorCode, status?: number) {
    super(messages[code])
    this.name = "HttpError"
    this.code = code
    this.status = status
  }
}

const maxResponseBytes = 1 << 20
const client = axios.create({
  adapter: "http",
  maxRedirects: 0,
  maxContentLength: maxResponseBytes,
  maxBodyLength: maxResponseBytes,
  // Runtime 直连用户配置的地址，不隐式读取进程代理。
  proxy: false,
})

function failure(error: unknown, signal: AbortSignal): never {
  signal.throwIfAborted()
  if (error instanceof HttpError) throw error
  if (axios.isAxiosError(error)) {
    if (
      error.code === AxiosError.ERR_BAD_RESPONSE &&
      error.message === `maxContentLength size of ${maxResponseBytes} exceeded`
    ) {
      throw new HttpError("RESPONSE_TOO_LARGE")
    }
    if (
      error.response &&
      (error.response.status < 200 || error.response.status >= 300)
    ) {
      throw new HttpError("HTTP_STATUS", error.response.status)
    }
  }
  // 不携带含凭据的 Axios config、原始响应或 cause。
  throw new HttpError("NETWORK_ERROR")
}

function json(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new HttpError("INVALID_RESPONSE")
  }
}

async function requestJson(
  url: URL,
  headers: Headers,
  signal: AbortSignal,
  body?: unknown
): Promise<unknown> {
  signal.throwIfAborted()
  try {
    const response = await client.request<Buffer>({
      url: url.href,
      method: body === undefined ? "GET" : "POST",
      data: body,
      headers: Object.fromEntries(headers),
      signal,
      responseType: "arraybuffer",
    })
    signal.throwIfAborted()
    const contentType = String(response.headers["content-type"] ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase()
    if (
      contentType &&
      contentType !== "application/json" &&
      !/^application\/[\w.-]+\+json$/.test(contentType)
    ) {
      throw new HttpError("INVALID_RESPONSE")
    }
    let text: string
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(response.data)
    } catch {
      throw new HttpError("INVALID_RESPONSE")
    }
    return json(text)
  } catch (error) {
    return failure(error, signal)
  }
}

export function getJson(
  url: URL,
  headers: Headers,
  signal: AbortSignal
): Promise<unknown> {
  return requestJson(url, headers, signal)
}

export function postJson(
  url: URL,
  headers: Headers,
  body: unknown,
  signal: AbortSignal
): Promise<unknown> {
  return requestJson(url, headers, signal, body)
}

/** 有界增量读取 SSE/NDJSON；协议层负责校验文本、终止事件和供应商错误。 */
export async function postStream(
  url: URL,
  headers: Headers,
  body: unknown,
  signal: AbortSignal,
  format: "sse" | "ndjson",
  onEvent: (value: unknown) => void,
  options?: { allowMissingContentType: boolean }
): Promise<void> {
  signal.throwIfAborted()
  let stream: Readable | undefined
  try {
    const response = await client.request<Readable>({
      url: url.href,
      method: "POST",
      data: body,
      headers: Object.fromEntries(headers),
      signal,
      responseType: "stream",
      validateStatus: () => true,
    })
    stream = response.data
    if (response.status < 200 || response.status >= 300)
      throw new HttpError("HTTP_STATUS", response.status)
    const type = String(response.headers["content-type"] ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase()
    const matchesFormat =
      format === "sse"
        ? type === "text/event-stream"
        : [
            "application/x-ndjson",
            "application/ndjson",
            "application/json",
          ].includes(type)
    if (!matchesFormat && (type || !options?.allowMissingContentType)) {
      throw new HttpError("INVALID_RESPONSE")
    }
    const decoder = new TextDecoder("utf-8", { fatal: true })
    let bytes = 0,
      pending = "",
      data: string[] = []
    const dispatch = () => {
      if (data.length) {
        const value = data.join("\n")
        onEvent(value === "[DONE]" ? value : json(value))
        data = []
      }
    }
    const line = (value: string) => {
      if (format === "ndjson") {
        if (value.trim()) onEvent(json(value))
        return
      }
      if (value === "") dispatch()
      else if (value.startsWith("data:"))
        data.push(value.slice(5).replace(/^ /, ""))
    }
    for await (const chunk of stream) {
      signal.throwIfAborted()
      bytes += chunk.length
      if (bytes > maxResponseBytes) throw new HttpError("RESPONSE_TOO_LARGE")
      try {
        pending += decoder.decode(chunk, { stream: true })
      } catch {
        throw new HttpError("INVALID_RESPONSE")
      }
      let end: number
      while ((end = pending.indexOf("\n")) >= 0) {
        line(pending.slice(0, end).replace(/\r$/, ""))
        pending = pending.slice(end + 1)
      }
    }
    try {
      pending += decoder.decode()
    } catch {
      throw new HttpError("INVALID_RESPONSE")
    }
    if (pending) line(pending.replace(/\r$/, ""))
    dispatch()
    signal.throwIfAborted()
  } catch (error) {
    // onEvent 仅允许抛通用格式错误；供应商内容从不成为公开错误。
    return failure(error, signal)
  } finally {
    stream?.destroy()
  }
}
