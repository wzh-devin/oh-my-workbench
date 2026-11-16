import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const anthropicAdapter: ProtocolAdapter = {
  revision: "anthropic:1",
  async testProvider(_connection, signal) {
    const url = endpoint(_connection.baseUrl, "models", "v1")
    url.searchParams.set("limit", "1")

    const headers = authHeaders(_connection, "x-api-key")

    if (!headers.has("anthropic-version")) {
      headers.set("anthropic-version", "2023-06-01")
    }

    const body = await getJson(url, headers, signal)

    assertCatalog(body, "data", "id")
  },
}
