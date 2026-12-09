import { readCatalog } from "../catalog.ts"
import { validObject } from "../connection.ts"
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
  maxOutputTokens: "num_predict",
  temperature: "temperature",
  topP: "top_p",
  topK: "top_k",
  seed: "seed",
  stop: "stop",
  presencePenalty: "presence_penalty",
  frequencyPenalty: "frequency_penalty",
} as const

export const ollamaAdapter: ProviderAdapter = {
  revision: "ollama:1",
  piApi: "openai-completions",
  parameterMap,
  applyPayloadOptions(body, options) {
    return {
      ...body,
      options: { ...validObject(body.options ?? {}), ...options },
    }
  },
  resolvePiBaseUrl(baseUrl) {
    const href = baseUrl.href.replace(/\/$/, "")
    return href.endsWith("/v1") ? href : `${href}/v1`
  },

  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "tags", "api")
    return readCatalog(
      url,
      authHeaders(connection, "Authorization", "Bearer "),
      { field: "models", id: "name", protocol: "ollama" },
      signal
    )
  },

  async testProvider(connection, signal) {
    const body = await getJson(
      endpoint(connection.baseUrl, "tags", "api"),
      authHeaders(connection, "Authorization", "Bearer "),
      signal
    )
    assertCatalog(body, "models", "name")
  },

  async testModel(connection, input, signal) {
    const options = resolveParameters(input.config, parameterMap)
    const body = {
      model: input.modelId,
      options: { ...options, num_predict: resolveOutputLimit(input) },
      messages: [
        {
          role: "user",
          content:
            input.check === "vision"
              ? probeVisionPrompt
              : input.check === "tools"
                ? probeToolPrompt
                : probePrompt,
          ...(input.check === "vision"
            ? { images: [probeVisionPngBase64] }
            : {}),
        },
      ],
      stream: input.check === "streaming",
      ...(input.check === "tools"
        ? { tools: [{ type: "function", function: probeTool }] }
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
  },
}
