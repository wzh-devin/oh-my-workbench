import type { ProviderConnection } from "./connection.ts"
import { TestFailure } from "./errors.ts"
import { HttpError } from "./http.ts"
import type { ModelRequest } from "./types.ts"

export const probePrompt = "Reply with the single word OK."
export const probeToolPrompt =
  "Call the connection_test tool with value OK. Do not answer with text."
export const probeVisionPrompt =
  "Reply with the single word OK if you can see this image."
/** 1x1 合法 PNG 探针图片（base64），用于实测模型是否真正接受原生多模态图片输入。 */
export const probeVisionPngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
export const probeVisionDataUrl = `data:image/png;base64,${probeVisionPngBase64}`
export const probeTool = {
  name: "connection_test",
  description: "Return a connection test value. No side effects.",
  parameters: {
    type: "object",
    properties: { value: { type: "string", enum: ["OK"] } },
    required: ["value"],
    additionalProperties: false,
  },
}

export function endpoint(baseUrl: URL, path: string, prefix?: string): URL {
  const url = new URL(baseUrl)
  let base = url.pathname.replace(/\/+$/, "")
  if (prefix && !base.endsWith(`/${prefix}`)) base += `/${prefix}`
  url.pathname = `${base}/${path}`
  return url
}

export function authHeaders(
  connection: ProviderConnection,
  name: string,
  prefix = ""
): Headers {
  const headers = new Headers(connection.headers)
  if (connection.apiKey !== undefined) {
    headers.set(name, prefix + connection.apiKey)
  }
  return headers
}

export function assertCatalog(
  value: unknown,
  field: string,
  idField: string
): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TestFailure("INVALID_RESPONSE")
  }
  const body = value as Record<string, unknown>
  const entries = body[field]
  if (Object.hasOwn(body, "error") || !Array.isArray(entries)) {
    throw new TestFailure("INVALID_RESPONSE")
  }
  for (const entry of entries) {
    if (
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      typeof entry[idField] !== "string" ||
      !entry[idField].trim()
    ) {
      throw new TestFailure("INVALID_RESPONSE")
    }
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError("INVALID_RESPONSE")
  }
  const result = value as Record<string, unknown>
  if (result.error) throw new HttpError("INVALID_RESPONSE")
  return result
}

export function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new HttpError("INVALID_RESPONSE")
  return value
}

export function text(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0
}

export function requireResult(valid: boolean): void {
  if (!valid) throw new HttpError("INVALID_RESPONSE")
}

export function toolCall(name: unknown, args: unknown): boolean {
  if (name !== probeTool.name) return false
  if (typeof args === "string") {
    try {
      args = JSON.parse(args) as unknown
    } catch {
      return false
    }
  }
  return (
    !!args &&
    typeof args === "object" &&
    !Array.isArray(args) &&
    Object.keys(args).length === 1 &&
    (args as Record<string, unknown>).value === "OK"
  )
}

/** 仅映射明确支持的默认参数；拒绝不能解释的参数，避免“测试通过”却没使用配置。 */
export function resolveParameters(
  config: Record<string, unknown>,
  mapping: Readonly<Record<string, string>>
): Record<string, unknown> {
  const defaults = config.defaults ?? {}
  const options = config.providerOptions ?? {}
  if (
    !defaults ||
    typeof defaults !== "object" ||
    Array.isArray(defaults) ||
    !options ||
    typeof options !== "object" ||
    Array.isArray(options)
  ) {
    throw new TestFailure("INVALID_CONFIG")
  }
  const result: Record<string, unknown> = { ...options }
  const reserved =
    /^(model|messages|input|contents|stream|tools|tool_choice|toolConfig|system|store|n|candidateCount|generationConfig|max_tokens|max_completion_tokens|max_output_tokens|options)$/
  if (Object.keys(result).some((key) => reserved.test(key))) {
    throw new TestFailure("INVALID_CONFIG")
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (value === null) continue
    if (!mapping[key]) throw new TestFailure("INVALID_CONFIG")
    result[mapping[key]] = value
  }
  return result
}

export function resolveOutputLimit(
  input: Pick<ModelRequest, "config">
): number {
  const defaults = input.config.defaults as Record<string, unknown> | undefined
  const limits = input.config.limits as Record<string, unknown> | undefined
  const values = [
    defaults?.maxOutputTokens,
    limits?.output,
    limits?.context,
  ].filter((value) => value != null)
  if (
    values.some(
      (value) =>
        typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0
    )
  ) {
    throw new TestFailure("INVALID_CONFIG")
  }
  return Math.min(1024, ...(values as number[]))
}
