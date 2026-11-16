import { TestFailure } from "../errors.ts"
import type { ProviderConnection } from "../connection.ts"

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
  if (connection.apiKey !== undefined)
    headers.set(name, prefix + connection.apiKey)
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
