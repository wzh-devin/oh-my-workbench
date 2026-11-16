import { postJson, postStream } from "../../../shared/http.ts"
import type { ProviderConnection } from "../../connection.ts"
import { authHeaders, endpoint } from "../shared.ts"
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

export async function testModel(
  connection: ProviderConnection,
  input: ModelRequest,
  signal: AbortSignal
): Promise<void> {
  const options = parameters(input, {
    maxOutputTokens: "num_predict",
    temperature: "temperature",
    topP: "top_p",
    topK: "top_k",
    seed: "seed",
    stop: "stop",
    presencePenalty: "presence_penalty",
    frequencyPenalty: "frequency_penalty",
  })
  const body = {
    model: input.modelId,
    options: { ...options, num_predict: outputLimit(input) },
    messages: [
      { role: "user", content: input.check === "tools" ? toolPrompt : prompt },
    ],
    stream: input.check === "streaming",
    ...(input.check === "tools"
      ? { tools: [{ type: "function", function: tool }] }
      : {}),
  }
  const url = endpoint(connection.baseUrl, "chat", "api")
  const headers = authHeaders(connection, "Authorization", "Bearer ")
  if (input.check === "streaming") {
    let received = false,
      done = false
    await postStream(url, headers, body, signal, "ndjson", (value) => {
      requireResult(!done)
      const event = object(value)
      received ||= text(object(event.message).content)
      done = event.done === true
    })
    requireResult(received && done)
    return
  }
  const result = object(await postJson(url, headers, body, signal))
  requireResult(result.done === true)
  const message = object(result.message)
  requireResult(
    input.check === "tools"
      ? array(message.tool_calls).some((value) => {
          const fn = object(object(value).function)
          return toolCall(fn.name, fn.arguments)
        })
      : text(message.content)
  )
}
