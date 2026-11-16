import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const ollamaAdapter: ProtocolAdapter = {
  revision: "ollama:1",

  async testProvider(_connection, signal) {
    const body = await getJson(
      endpoint(_connection.baseUrl, "tags", "api"),
      authHeaders(_connection, "Authorization", "Bearer "),
      signal
    )

    assertCatalog(body, "models", "name")
  },
}
