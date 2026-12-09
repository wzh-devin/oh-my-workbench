import { validateHeaderName, validateHeaderValue } from "node:http"
import { CODEX_AUTH_TYPE, CODEX_BASE_URL, CODEX_PROTOCOL } from "./codex.ts"
import { TestFailure } from "./errors.ts"
import type { ProviderSnapshot } from "./types.ts"

export type ProviderConnection = Readonly<{
  baseUrl: URL
  headers: Headers
  apiKey?: string
  timeoutMs: number
}>

export function validObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TestFailure("INVALID_CONFIG")
  }
  return value as Record<string, unknown>
}

export function parseConnection(input: ProviderSnapshot): ProviderConnection {
  try {
    const config = validObject(JSON.parse(input.configJson.toString("utf8")))
    const credentials = validObject(
      JSON.parse(input.credentialsJson.toString("utf8"))
    )
    if (
      typeof config.baseUrl !== "string" ||
      /[\s\\?#]/u.test(config.baseUrl)
    ) {
      throw new TestFailure("INVALID_CONFIG")
    }
    const baseUrl = new URL(config.baseUrl)
    if (
      !/^https?:$/.test(baseUrl.protocol) ||
      !baseUrl.hostname ||
      baseUrl.username ||
      baseUrl.password ||
      typeof config.defaultProtocol !== "string" ||
      config.defaultProtocol !== input.protocol ||
      typeof config.timeoutMs !== "number" ||
      !Number.isInteger(config.timeoutMs) ||
      config.timeoutMs < 1 ||
      config.timeoutMs > 300_000
    ) {
      throw new TestFailure("INVALID_CONFIG")
    }
    const codex = input.protocol === CODEX_PROTOCOL
    if (
      codex !== (config.authType === CODEX_AUTH_TYPE) ||
      (codex && (config.baseUrl !== CODEX_BASE_URL || config.headers != null))
    ) {
      throw new TestFailure("INVALID_CONFIG")
    }
    const headers = new Headers()
    for (const [name, value] of Object.entries(
      validObject(config.headers ?? {})
    )) {
      if (
        typeof value !== "string" ||
        /authorization|cookie|key|token|secret|^(host|content-length|transfer-encoding|connection|proxy-connection|keep-alive|te|trailer|upgrade)$/i.test(
          name
        )
      ) {
        throw new TestFailure("INVALID_CONFIG")
      }
      validateHeaderName(name)
      validateHeaderValue(name, value)
      headers.set(name, value)
    }
    headers.set("Accept", "application/json")
    let apiKey: string | undefined
    if (codex || config.authType === "api_key") {
      const token = codex ? credentials.accessToken : credentials.apiKey
      if (
        typeof token !== "string" ||
        !token ||
        token.length > 16_384 ||
        /\s/u.test(token)
      ) {
        throw new TestFailure("INVALID_CONFIG")
      }
      validateHeaderValue("Authorization", token)
      apiKey = token
    } else if (
      config.authType !== "none" ||
      Object.keys(credentials).length > 0
    ) {
      throw new TestFailure("INVALID_CONFIG")
    }
    return { baseUrl, headers, apiKey, timeoutMs: config.timeoutMs }
  } catch (error) {
    if (error instanceof TestFailure) throw error
    if (error instanceof SyntaxError || error instanceof TypeError) {
      throw new TestFailure("INVALID_CONFIG")
    }
    throw error
  }
}
