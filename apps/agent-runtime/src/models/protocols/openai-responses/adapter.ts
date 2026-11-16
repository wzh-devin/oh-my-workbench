import { authHeaders, endpoint } from "../shared.ts"
import { readCatalog } from "../catalog.ts"
import { testModel } from "./model.ts"
import { openaiAdapter } from "../openai/adapter.ts"
import type { ProtocolAdapter } from "../types.ts"

export const openaiResponsesAdapter: ProtocolAdapter = {
  revision: "openai-responses:1",
  testModel,
  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    return readCatalog(
      url,
      authHeaders(connection, "Authorization", "Bearer "),
      { field: "data", id: "id", protocol: "openai-responses" },
      signal
    )
  },
  testProvider: openaiAdapter.testProvider,
}
