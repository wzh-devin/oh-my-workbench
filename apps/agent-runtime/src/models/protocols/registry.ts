import { TestFailure } from "../errors.ts"
import { anthropicAdapter } from "./anthropic/adapter.ts"
import { geminiAdapter } from "./gemini/adapter.ts"
import { ollamaAdapter } from "./ollama/adapter.ts"
import { openaiAdapter } from "./openai/adapter.ts"
import { openaiResponsesAdapter } from "./openai-responses/adapter.ts"
import type { ProtocolAdapter } from "./types.ts"

const protocolAdapters: ReadonlyMap<string, ProtocolAdapter> = new Map([
  ["openai", openaiAdapter],
  ["openai-responses", openaiResponsesAdapter],
  ["anthropic", anthropicAdapter],
  ["gemini", geminiAdapter],
  ["ollama", ollamaAdapter],
])

export function getProtocolAdapter(protocol: string): ProtocolAdapter {
  const adapter = protocolAdapters.get(protocol)
  if (!adapter) throw new TestFailure("UNSUPPORTED_PROTOCOL")
  return adapter
}
