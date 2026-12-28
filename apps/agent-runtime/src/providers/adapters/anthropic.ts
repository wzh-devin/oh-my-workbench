import { readCatalog } from "../catalog.ts"
import type { ProviderConnection } from "../connection.ts"
import { getJson, postJson, postStream } from "../http.ts"
import {
  array,
  assertCatalog,
  authHeaders,
  endpoint,
  object,
  probePrompt,
  probeTool,
  probeToolPrompt,
  probeVisionPngBase64,
  probeVisionPrompt,
  requireResult,
  resolveOutputLimit,
  resolveParameters,
  text,
  toolCall,
} from "../protocol-utils.ts"
import type { ProviderAdapter } from "../types.ts"

const parameterMap = {
  maxOutputTokens: "max_tokens",
  temperature: "temperature",
  topP: "top_p",
  topK: "top_k",
  stop: "stop_sequences",
  reasoningBudget: "thinking",
  reasoningEffort: "reasoningEffort",
} as const

const EFFORT_BUDGETS: Record<string, number> = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 32768,
}

function anthropicHeaders(connection: ProviderConnection): Headers {
  const result = authHeaders(connection, "x-api-key")
  if (!result.has("anthropic-version")) {
    result.set("anthropic-version", "2023-06-01")
  }
  return result
}

function normalizeOptions(options: Record<string, unknown>): void {
  const effort =
    typeof options.reasoningEffort === "string"
      ? options.reasoningEffort
      : undefined
  delete options.reasoningEffort
  if (effort === "off") {
    delete options.thinking
    return
  }
  if (typeof options.thinking === "number") {
    options.thinking = { type: "enabled", budget_tokens: options.thinking }
  } else if (effort && EFFORT_BUDGETS[effort]) {
    options.thinking = {
      type: "enabled",
      budget_tokens: EFFORT_BUDGETS[effort],
    }
  }
}

export const anthropicAdapter: ProviderAdapter = {
  revision: "anthropic:1",
  piApi: "anthropic-messages",
  parameterMap,
  normalizeOptions,
  resolvePiBaseUrl(baseUrl) {
    const href = baseUrl.href.replace(/\/$/, "")
    return href.endsWith("/v1") ? href : `${href}/v1`
  },

  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models", "v1")
    url.searchParams.set("limit", "1000")
    return readCatalog(
      url,
      anthropicHeaders(connection),
      {
        field: "data",
        id: "id",
        protocol: "anthropic",
        name: "display_name",
        pagination: "anthropic",
        /** 仅投影明确的 supported 布尔值，server_tools 不代表客户端函数调用。 */
        extractConfig(entry) {
          const source = entry.capabilities
          if (!source || typeof source !== "object" || Array.isArray(source))
            return
          const capabilities: Record<string, boolean> = {}
          for (const [field, key] of Object.entries({
            image_input: "vision",
            thinking: "reasoning",
            structured_outputs: "structuredOutput",
          })) {
            const item = (source as Record<string, unknown>)[field]
            if (
              item &&
              typeof item === "object" &&
              "supported" in item &&
              typeof item.supported === "boolean"
            ) {
              capabilities[key] = item.supported
            }
          }
          if (Object.keys(capabilities).length) return { capabilities }
        },
      },
      signal
    )
  },

  async testProvider(connection, signal) {
    const url = endpoint(connection.baseUrl, "models", "v1")
    url.searchParams.set("limit", "1")
    const body = await getJson(url, anthropicHeaders(connection), signal)
    assertCatalog(body, "data", "id")
  },

  async testModel(connection, input, signal) {
    const options = resolveParameters(input.config, parameterMap)
    normalizeOptions(options)
    const body = {
      ...options,
      model: input.modelId,
      max_tokens: resolveOutputLimit(input),
      messages: [
        {
          role: "user",
          content:
            input.check === "vision"
              ? [
                  {
                    type: "image",
                    source: {
                      type: "base64",
                      media_type: "image/png",
                      data: probeVisionPngBase64,
                    },
                  },
                  { type: "text", text: probeVisionPrompt },
                ]
              : input.check === "tools"
                ? probeToolPrompt
                : probePrompt,
        },
      ],
      stream: input.check === "streaming",
      ...(input.check === "tools"
        ? {
            tools: [
              {
                name: probeTool.name,
                description: probeTool.description,
                input_schema: probeTool.parameters,
              },
            ],
            tool_choice: { type: "tool", name: probeTool.name },
          }
        : {}),
    }
    const url = endpoint(connection.baseUrl, "messages", "v1")
    const headers = anthropicHeaders(connection)
    if (input.check === "streaming") {
      let received = false,
        done = false,
        stopped = false
      await postStream(url, headers, body, signal, "sse", (value) => {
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
    const result = object(await postJson(url, headers, body, signal))
    requireResult(result.type === "message")
    requireResult(
      array(result.content).some((value) => {
        const part = object(value)
        return input.check === "tools"
          ? part.type === "tool_use" && toolCall(part.name, part.input)
          : part.type === "text" && text(part.text)
      })
    )
  },
}
