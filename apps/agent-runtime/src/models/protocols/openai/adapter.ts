import { readCatalog } from "../catalog.ts"
import { testModel } from "./model.ts"
import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const openaiAdapter: ProtocolAdapter = {
  revision: "openai:1",
  testModel,
  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    return readCatalog(
      url,
      authHeaders(connection, "Authorization", "Bearer "),
      { field: "data", id: "id", protocol: "openai" },
      signal
    )
  },
  async testProvider(_connection, signal) {
    const body = await getJson(
      endpoint(_connection.baseUrl, "models"),
      authHeaders(_connection, "Authorization", "Bearer "),
      signal
    )

    assertCatalog(body, "data", "id")
  },
}
