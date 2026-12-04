import { authHeaders, object } from "./protocol-utils.ts"
import type { ProviderConnection } from "./connection.ts"
import { TestFailure } from "./errors.ts"

export const CODEX_PROTOCOL = "openai-codex-responses"
export const CODEX_BASE_URL = "https://chatgpt.com/backend-api/codex"
export const CODEX_AUTH_TYPE = "codex_oauth"

/** Codex binds its conversation and catalog APIs to the account in the access token. */
export function codexHeaders(connection: ProviderConnection): Headers {
  const headers = authHeaders(connection, "Authorization", "Bearer ")
  try {
    const encoded = connection.apiKey?.split(".")[1] ?? ""
    const claims = object(
      JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
    )
    const accountId = object(
      claims["https://api.openai.com/auth"]
    ).chatgpt_account_id
    if (typeof accountId !== "string" || !accountId) {
      throw new TestFailure("AUTH_FAILED")
    }
    headers.set("ChatGPT-Account-Id", accountId)
  } catch {
    throw new TestFailure("AUTH_FAILED")
  }
  headers.set("originator", "oh-my-workbench")
  return headers
}
