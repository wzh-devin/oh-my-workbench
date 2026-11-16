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
    maxOutputTokens: "max_output_tokens",
    temperature: "temperature",
    topP: "top_p",
    reasoningEffort: "reasoning",
  })
  if (typeof options.reasoning === "string")
    options.reasoning = { effort: options.reasoning }
  const body = {
    ...options,
    model: input.modelId,
    max_output_tokens: outputLimit(input),
    store: false,
    input: input.check === "tools" ? toolPrompt : prompt,
    stream: input.check === "streaming",
    ...(input.check === "tools"
      ? {
          tools: [{ type: "function", ...tool, strict: true }],
          tool_choice: { type: "function", name: tool.name },
        }
      : {}),
  }
  const url = endpoint(connection.baseUrl, "responses")
  const headers = authHeaders(connection, "Authorization", "Bearer ")
  if (input.check === "streaming") {
    let received = false,
      done = false
    await postStream(url, headers, body, signal, "sse", (value) => {
      const event = object(value)
      requireResult(
        !done &&
          !["error", "response.failed", "response.incomplete"].includes(
            String(event.type)
          )
      )
      if (event.type === "response.output_text.delta")
        received ||= text(event.delta)
      if (event.type === "response.completed") {
        requireResult(object(event.response).status === "completed")
        done = true
      }
    })
    requireResult(received && done)
    return
  }
  const result = object(await postJson(url, headers, body, signal))
  requireResult(result.status === "completed")
  requireResult(
    array(result.output).some((value) => {
      const item = object(value)
      if (input.check === "tools")
        return (
          item.type === "function_call" && toolCall(item.name, item.arguments)
        )
      return (
        item.type === "message" &&
        array(item.content).some((value) => {
          const part = object(value)
          return part.type === "output_text" && text(part.text)
        })
      )
    })
  )
}
