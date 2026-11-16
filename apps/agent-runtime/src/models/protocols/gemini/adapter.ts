import { readCatalog } from "../catalog.ts"
import { testModel } from "./model.ts"
import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const geminiAdapter: ProtocolAdapter = {
  revision: "gemini:1",
  testModel,
  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    url.searchParams.set("pageSize", "1000")
    return readCatalog(
      url,
      authHeaders(connection, "x-goog-api-key"),
      {
        field: "models",
        id: "name",
        protocol: "gemini",
        name: "displayName",
        pagination: "gemini",
      },
      signal
    )
  },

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
