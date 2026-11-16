import { readCatalog } from "../catalog.ts"
import { testModel } from "./model.ts"
import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const ollamaAdapter: ProtocolAdapter = {
  revision: "ollama:1",
  testModel,
  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "tags", "api")
    return readCatalog(
      url,
      authHeaders(connection, "Authorization", "Bearer "),
      { field: "models", id: "name", protocol: "ollama" },
      signal
    )
  },

  async testProvider(_connection, signal) {
    const body = await getJson(
      endpoint(_connection.baseUrl, "tags", "api"),
      authHeaders(_connection, "Authorization", "Bearer "),
      signal
    )

    assertCatalog(body, "models", "name")
  },
}
