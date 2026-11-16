import { postJson, postStream } from "../../../shared/http.ts"
import type { ProviderConnection } from "../../connection.ts"
import { endpoint } from "../shared.ts"
import {
  array,
  object,
  outputLimit,
  parameters,
  prompt,
  requireResult,
  text,
  tool,
  toolCall,
  toolPrompt,
  type ModelRequest,
} from "../testing.ts"
import { headers } from "./headers.ts"

export async function testModel(
  connection: ProviderConnection,
  input: ModelRequest,
  signal: AbortSignal
): Promise<void> {
  const options = parameters(input, {
    maxOutputTokens: "max_tokens",
    temperature: "temperature",
    topP: "top_p",
    topK: "top_k",
    stop: "stop_sequences",
    reasoningBudget: "thinking",
  })
  if (typeof options.thinking === "number")
    options.thinking = { type: "enabled", budget_tokens: options.thinking }
  const body = {
    ...options,
    model: input.modelId,
    max_tokens: outputLimit(input),
    messages: [
      { role: "user", content: input.check === "tools" ? toolPrompt : prompt },
    ],
    stream: input.check === "streaming",
    ...(input.check === "tools"
      ? {
          tools: [
            {
              name: tool.name,
              description: tool.description,
              input_schema: tool.parameters,
            },
          ],
          tool_choice: { type: "tool", name: tool.name },
        }
      : {}),
  }
  const url = endpoint(connection.baseUrl, "messages", "v1")
  if (input.check === "streaming") {
    let received = false,
      done = false,
      stopped = false
    await postStream(url, headers(connection), body, signal, "sse", (value) => {
      const event = object(value)
      requireResult(!done && event.type !== "error")
      if (event.type === "content_block_delta") {
        const delta = object(event.delta)
        if (delta.type === "text_delta") received ||= text(delta.text)
      }
      if (event.type === "message_delta") {
        const reason = object(event.delta).stop_reason
        requireResult(
          reason === "end_turn" ||
            reason === "max_tokens" ||
            reason === "stop_sequence"
        )
        stopped = true
      }
      if (event.type === "message_stop") done = true
    })
    requireResult(received && stopped && done)
    return
  }
  const result = object(await postJson(url, headers(connection), body, signal))
  requireResult(result.type === "message")
  requireResult(
    array(result.content).some((value) => {
      const part = object(value)
      return input.check === "tools"
        ? part.type === "tool_use" && toolCall(part.name, part.input)
        : part.type === "text" && text(part.text)
    })
  )
}
