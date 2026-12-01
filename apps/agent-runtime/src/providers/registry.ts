import { anthropicAdapter } from "./adapters/anthropic.ts"
import { geminiAdapter } from "./adapters/gemini.ts"
import { ollamaAdapter } from "./adapters/ollama.ts"
import { openaiResponsesAdapter } from "./adapters/openai-responses.ts"
import { openaiAdapter } from "./adapters/openai.ts"
import { TestFailure } from "./errors.ts"
import type { ProviderAdapter } from "./types.ts"

const adapters: ReadonlyMap<string, ProviderAdapter> = new Map([
  ["openai", openaiAdapter],
  ["openai-responses", openaiResponsesAdapter],
  ["anthropic", anthropicAdapter],
  ["gemini", geminiAdapter],
  ["ollama", ollamaAdapter],
])

export function getProviderAdapter(protocol: string): ProviderAdapter {
  const adapter = adapters.get(protocol)
  if (!adapter) throw new TestFailure("UNSUPPORTED_PROTOCOL")
  return adapter
}
