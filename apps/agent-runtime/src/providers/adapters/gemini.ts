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
  maxOutputTokens: "maxOutputTokens",
  temperature: "temperature",
  topP: "topP",
  topK: "topK",
  seed: "seed",
  stop: "stopSequences",
  presencePenalty: "presencePenalty",
  frequencyPenalty: "frequencyPenalty",
  reasoningBudget: "thinkingConfig",
  reasoningEffort: "reasoningEffort",
} as const

const EFFORT_BUDGETS: Record<string, number> = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 32768,
}

function normalizeOptions(options: Record<string, unknown>): void {
  const effort =
    typeof options.reasoningEffort === "string"
      ? options.reasoningEffort
      : undefined
  delete options.reasoningEffort
  if (effort === "off") {
    delete options.thinkingConfig
    return
  }
  if (typeof options.thinkingConfig === "number") {
    options.thinkingConfig = { thinkingBudget: options.thinkingConfig }
  } else if (effort && EFFORT_BUDGETS[effort]) {
    options.thinkingConfig = { thinkingBudget: EFFORT_BUDGETS[effort] }
  }
}

export const geminiAdapter: ProviderAdapter = {
  revision: "gemini:1",
  piApi: "google-generative-ai",
  parameterMap,
  normalizeOptions,
  applyPayloadOptions(body, options) {
    return {
      ...body,
      generationConfig: {
        ...validObject(body.generationConfig ?? {}),
        ...options,
      },
    }
  },

  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    url.searchParams.set("pageSize", "1000")
    return readCatalog(
      url,
      authHeaders(connection, "x-goog-api-key"),
      {
        field: "models",
        id: "name",
        protocol: "gemini",
        name: "displayName",
        pagination: "gemini",
      },
      signal
    )
  },

  async testProvider(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    url.searchParams.set("pageSize", "1")
    const body = await getJson(
      url,
      authHeaders(connection, "x-goog-api-key"),
      signal
    )
    assertCatalog(body, "models", "name")
  },

  async testModel(connection, input, signal) {
    const config = resolveParameters(input.config, parameterMap)
    normalizeOptions(config)
    const body = {
      contents: [
        {
          role: "user",
          parts:
            input.check === "vision"
              ? [
                  {
                    inlineData: {
                      mimeType: "image/png",
                      data: probeVisionPngBase64,
                    },
                  },
                  { text: probeVisionPrompt },
                ]
              : [
                  {
                    text:
                      input.check === "tools" ? probeToolPrompt : probePrompt,
                  },
                ],
        },
      ],
      generationConfig: {
        ...config,
        maxOutputTokens: resolveOutputLimit(input),
      },
      ...(input.check === "tools"
        ? {
            tools: [
              {
                functionDeclarations: [
                  {
                    name: probeTool.name,
                    description: probeTool.description,
                    parameters: {
                      type: "OBJECT",
                      properties: { value: { type: "STRING", enum: ["OK"] } },
                      required: ["value"],
                    },
                  },
                ],
              },
            ],
            toolConfig: {
              functionCallingConfig: {
                mode: "ANY",
                allowedFunctionNames: [probeTool.name],
              },
            },
          }
        : {}),
    }
    // 整个 ID 只作为一个路径片段，禁止通过 ID 注入查询、路径或其他模型。
    const modelId = input.modelId.replace(/^models\//, "")
    const url = endpoint(
      connection.baseUrl,
      `models/${encodeURIComponent(modelId)}:${input.check === "streaming" ? "streamGenerateContent" : "generateContent"}`
    )
    const headers = authHeaders(connection, "x-goog-api-key")
    const inspect = (value: unknown) => {
      const result = object(value)
      const candidate = object(array(result.candidates)[0])
      requireResult(
        !candidate.finishReason ||
          candidate.finishReason === "STOP" ||
          candidate.finishReason === "MAX_TOKENS"
      )
      return { candidate, parts: array(object(candidate.content).parts) }
    }
    if (input.check === "streaming") {
      url.searchParams.set("alt", "sse")
      let received = false,
        done = false
      await postStream(url, headers, body, signal, "sse", (value) => {
        requireResult(!done)
        const { candidate, parts } = inspect(value)
        received ||= parts.some((partValue) => {
          const part = object(partValue)
          return part.thought !== true && text(part.text)
        })
        done =
          candidate.finishReason === "STOP" ||
          candidate.finishReason === "MAX_TOKENS"
      })
      requireResult(received && done)
      return
    }
    const { parts } = inspect(await postJson(url, headers, body, signal))
    requireResult(
      parts.some((partValue) => {
        const part = object(partValue)
        if (input.check !== "tools") {
          return part.thought !== true && text(part.text)
        }
        if (!part.functionCall) return false
        const call = object(part.functionCall)
        return toolCall(call.name, call.args)
      })
    )
  },
}
