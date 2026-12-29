import { readCatalog } from "../catalog.ts"
import { getJson, HttpError, postJson, postStream } from "../http.ts"
import {
  array,
  assertCatalog,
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

const parameterMap = {
  maxOutputTokens: "max_tokens",
  temperature: "temperature",
  topP: "top_p",
  frequencyPenalty: "frequency_penalty",
  presencePenalty: "presence_penalty",
  seed: "seed",
  stop: "stop",
  reasoningEffort: "reasoning_effort",
} as const

/** 只读取兼容目录明确返回的参数、输入类型与上下文，不推断推理档位。 */
function extractCatalogConfig(
  entry: Record<string, unknown>
): Record<string, unknown> {
  const capabilities: Record<string, boolean> = {}
  const parameters = entry.supported_parameters
  if (
    Array.isArray(parameters) &&
    parameters.every((item) => typeof item === "string")
  ) {
    if (parameters.includes("tools")) capabilities.tools = true
    if (parameters.includes("parallel_tool_calls"))
      capabilities.parallelTools = true
    if (
      parameters.includes("structured_outputs") ||
      parameters.includes("response_format")
    )
      capabilities.structuredOutput = true
    if (parameters.includes("prompt_cache_key")) capabilities.promptCache = true
    if (
      parameters.includes("reasoning") ||
      parameters.includes("include_reasoning")
    )
      capabilities.reasoning = true
  }
  const architecture = entry.architecture
  if (
    architecture &&
    typeof architecture === "object" &&
    "input_modalities" in architecture
  ) {
    const inputs = architecture.input_modalities
    if (
      Array.isArray(inputs) &&
      inputs.length &&
      inputs.every((item) => typeof item === "string")
    )
      capabilities.vision = inputs.includes("image")
  }
  const context = entry.context_length
  return {
    ...(Object.keys(capabilities).length ? { capabilities } : {}),
    ...(typeof context === "number" &&
    Number.isSafeInteger(context) &&
    context > 0
      ? { limits: { context } }
      : {}),
  }
}

export const openaiAdapter: ProviderAdapter = {
  revision: "openai:1",
  piApi: "openai-completions",
  parameterMap,

  normalizeOptions(options) {
    if (options.reasoning_effort === "off") {
      delete options.reasoning_effort
    }
  },

  /** 读取服务商提供的模型名称和原始 ID。 */
  async listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    return readCatalog(
      url,
      authHeaders(connection, "Authorization", "Bearer "),
      {
        field: "data",
        id: "id",
        protocol: "openai",
        name: "name",
        extractConfig: extractCatalogConfig,
      },
      signal
    )
  },

  async testProvider(connection, signal) {
    const body = await getJson(
      endpoint(connection.baseUrl, "models"),
      authHeaders(connection, "Authorization", "Bearer "),
      signal
    )
    assertCatalog(body, "data", "id")
  },

  async testModel(connection, input, signal) {
    const options = resolveParameters(input.config, parameterMap)
    const body: Record<string, unknown> = {
      ...options,
      model: input.modelId,
      max_tokens: resolveOutputLimit(input),
      messages: [
        {
          role: "user",
          content:
            input.check === "vision"
              ? [
                  { type: "text", text: probeVisionPrompt },
                  { type: "image_url", image_url: { url: probeVisionDataUrl } },
                ]
              : input.check === "tools"
                ? probeToolPrompt
                : probePrompt,
        },
      ],
      stream: input.check === "streaming",
      ...(input.check === "tools"
        ? {
            tools: [{ type: "function", function: probeTool }],
            // 思考模式下部分兼容协议拒绝强制选工具；是否通过仍由实际工具结果决定。
            tool_choice: "auto",
          }
        : {}),
    }
    const url = endpoint(connection.baseUrl, "chat/completions")
    const headers = authHeaders(connection, "Authorization", "Bearer ")
    // OpenAI 新模型使用 max_completion_tokens，兼容供应商通常使用 max_tokens。
    // 仅在请求被 400 拒绝且尚未生成内容时切换一次；两次都保留相同输出上限。
    const send = async <T>(request: () => Promise<T>): Promise<T> => {
      try {
        return await request()
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 400) throw error
        delete body.max_tokens
        body.max_completion_tokens = resolveOutputLimit(input)
        return request()
      }
    }
    if (input.check === "streaming") {
      let received = false,
        done = false,
        finished = false
      await send(() =>
        postStream(url, headers, body, signal, "sse", (value) => {
          if (value === "[DONE]") {
            done = true
            return
          }
          requireResult(!done)
          for (const choice of array(object(value).choices)) {
            const item = object(choice)
            const delta = object(item.delta)
            received ||= text(delta.content)
            if (item.finish_reason != null) {
              requireResult(
                item.finish_reason === "stop" || item.finish_reason === "length"
              )
              finished = true
            }
          }
        })
      )
      requireResult(received && finished && done)
      return
    }
    const result = object(
      await send(() => postJson(url, headers, body, signal))
    )
    const choice = object(array(result.choices)[0])
    const message = object(choice.message)
    requireResult(
      input.check === "tools"
        ? array(message.tool_calls).some((value) => {
            const fn = object(object(value).function)
            return toolCall(fn.name, fn.arguments)
          })
        : text(message.content) &&
            (choice.finish_reason === "stop" ||
              choice.finish_reason === "length")
    )
  },
}
