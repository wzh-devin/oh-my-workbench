import axios, { AxiosError } from "axios"

const messages = {
  HTTP_STATUS: "HTTP 请求返回非成功状态",
  INVALID_RESPONSE: "HTTP 响应不是有效的 JSON",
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
  responseType: "arraybuffer",
  // 保持原先直连配置地址的行为，不隐式读取环境变量代理。
  proxy: false,
})

export async function getJson(
  url: URL,
  headers: Headers,
  signal: AbortSignal
): Promise<unknown> {
  signal.throwIfAborted()
  try {
    const response = await client.get<Buffer>(url.href, {
      headers: Object.fromEntries(headers),
      signal,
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
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        response.data
      )
      return JSON.parse(text) as unknown
    } catch {
      throw new HttpError("INVALID_RESPONSE")
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof HttpError) throw error
    if (axios.isAxiosError(error)) {
      // Axios 的大小超限与断流共用错误码，精确识别本地生成的超限消息。
      if (
        error.code === AxiosError.ERR_BAD_RESPONSE &&
        error.message ===
          `maxContentLength size of ${maxResponseBytes} exceeded`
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
    // Axios 错误对象含请求配置；只返回固定文案，不携带原始 error/cause。
    throw new HttpError("NETWORK_ERROR")
  }
}
