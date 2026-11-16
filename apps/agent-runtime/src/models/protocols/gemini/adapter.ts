import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const geminiAdapter: ProtocolAdapter = {
  revision: "gemini:1",

  async testProvider(_connection, signal) {
    const url = endpoint(_connection.baseUrl, "models")
    url.searchParams.set("pageSize", "1")

    const body = await getJson(
      url,
      authHeaders(_connection, "x-goog-api-key"),
      signal
    )

    assertCatalog(body, "models", "name")
  },
}
