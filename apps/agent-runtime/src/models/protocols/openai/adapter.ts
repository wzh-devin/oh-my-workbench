import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const openaiAdapter: ProtocolAdapter = {
  revision: "openai:1",
  async testProvider(_connection, signal) {
    const body = await getJson(
      endpoint(_connection.baseUrl, "models"),
      authHeaders(_connection, "Authorization", "Bearer "),
      signal
    )

    assertCatalog(body, "data", "id")
  },
}
