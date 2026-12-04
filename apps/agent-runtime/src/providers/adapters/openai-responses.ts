import { readCatalog } from "../catalog.ts"
import { postJson, postStream } from "../http.ts"
import {
  array,
  authHeaders,
  endpoint,
  object,
  probePrompt,
  probeTool,
  probeToolPrompt,
  probeVisionDataUrl,
  probeVisionPrompt,
  requireResult,
  resolveOutputLimit,
  resolveParameters,
  text,
  toolCall,
} from "../protocol-utils.ts"
import type { ProviderAdapter } from "../types.ts"
import { openaiAdapter } from "./openai.ts"

const parameterMap = {
  maxOutputTokens: "max_output_tokens",
  temperature: "temperature",
  topP: "top_p",
  reasoningEffort: "reasoning",
} as const

function normalizeOptions(options: Record<string, unknown>): void {
  if (options.reasoning === "off") {
    delete options.reasoning
  } else if (typeof options.reasoning === "string") {
    options.reasoning = { effort: options.reasoning }
  }
}

export const openaiResponsesAdapter: ProviderAdapter = {
  revision: "openai-responses:1",
  piApi: "openai-responses",
  parameterMap,
  normalizeOptions,
  testProvider: openaiAdapter.testProvider,

  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    return readCatalog(
      url,
      authHeaders(connection, "Authorization", "Bearer "),
      { field: "data", id: "id", protocol: "openai-responses" },
      signal
    )
  },

  async testModel(connection, input, signal) {
    const options = resolveParameters(input.config, parameterMap)
    normalizeOptions(options)
    const body = {
      ...options,
      model: input.modelId,
      max_output_tokens: resolveOutputLimit(input),
      store: false,
      input:
        input.check === "vision"
          ? [
              {
                role: "user",
                content: [
                  { type: "input_text", text: probeVisionPrompt },
                  {
                    type: "input_image",
                    image_url: probeVisionDataUrl,
                    detail: "low",
                  },
                ],
              },
            ]
          : input.check === "tools"
            ? probeToolPrompt
            : probePrompt,
      stream: input.check === "streaming",
      ...(input.check === "tools"
        ? {
            tools: [{ type: "function", ...probeTool, strict: true }],
            tool_choice: { type: "function", name: probeTool.name },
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
        if (event.type === "response.output_text.delta") {
          received ||= text(event.delta)
        }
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
        if (input.check === "tools") {
          return (
            item.type === "function_call" && toolCall(item.name, item.arguments)
          )
        }
        return (
          item.type === "message" &&
          array(item.content).some((partValue) => {
            const part = object(partValue)
            return part.type === "output_text" && text(part.text)
          })
        )
      })
    )
  },
}
