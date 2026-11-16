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
  const config = parameters(input, {
    maxOutputTokens: "maxOutputTokens",
    temperature: "temperature",
    topP: "topP",
    topK: "topK",
    seed: "seed",
    stop: "stopSequences",
    presencePenalty: "presencePenalty",
    frequencyPenalty: "frequencyPenalty",
    reasoningBudget: "thinkingConfig",
  })
  if (typeof config.thinkingConfig === "number")
    config.thinkingConfig = { thinkingBudget: config.thinkingConfig }
  const body = {
    contents: [
      {
        role: "user",
        parts: [{ text: input.check === "tools" ? toolPrompt : prompt }],
      },
    ],
    generationConfig: { ...config, maxOutputTokens: outputLimit(input) },
    ...(input.check === "tools"
      ? {
          tools: [
            {
              functionDeclarations: [
                {
                  name: tool.name,
                  description: tool.description,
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
              allowedFunctionNames: [tool.name],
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
      received ||= parts.some((value) => {
        const part = object(value)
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
    parts.some((value) => {
      const part = object(value)
      if (input.check !== "tools")
        return part.thought !== true && text(part.text)
      if (!part.functionCall) return false
      const call = object(part.functionCall)
      return toolCall(call.name, call.args)
    })
  )
}
