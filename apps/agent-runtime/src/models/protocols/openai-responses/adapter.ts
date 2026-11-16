import { openaiAdapter } from "../openai/adapter.ts"
import type { ProtocolAdapter } from "../types.ts"

export const openaiResponsesAdapter: ProtocolAdapter = {
  revision: "openai-responses:1",
  testProvider: openaiAdapter.testProvider,
}
