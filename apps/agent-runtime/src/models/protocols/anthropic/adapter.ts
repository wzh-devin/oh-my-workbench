import { headers } from "./headers.ts"
import { readCatalog } from "../catalog.ts"
import { testModel } from "./model.ts"
import { getJson } from "../../../shared/http.ts"
import { assertCatalog, authHeaders, endpoint } from "../shared.ts"
import type { ProtocolAdapter } from "../types.ts"

export const anthropicAdapter: ProtocolAdapter = {
  revision: "anthropic:1",
  testModel,
  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models", "v1")
    url.searchParams.set("limit", "1000")
    return readCatalog(
      url,
      headers(connection),
      {
        field: "data",
        id: "id",
        protocol: "anthropic",
        name: "display_name",
        pagination: "anthropic",
      },
      signal
    )
  },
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
