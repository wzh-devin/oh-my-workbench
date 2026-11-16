import type { ProviderConnection } from "../../connection.ts"
import { authHeaders } from "../shared.ts"
export function headers(connection: ProviderConnection): Headers {
  const result = authHeaders(connection, "x-api-key")
  if (!result.has("anthropic-version"))
    result.set("anthropic-version", "2023-06-01")
  return result
}
