import { HttpError, postJson, postStream } from "../../../shared/http.ts"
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
    maxOutputTokens: "max_tokens",
    temperature: "temperature",
    topP: "top_p",
    frequencyPenalty: "frequency_penalty",
    presencePenalty: "presence_penalty",
    seed: "seed",
    stop: "stop",
    reasoningEffort: "reasoning_effort",
  })
  const body: Record<string, unknown> = {
    ...options,
    model: input.modelId,
    max_tokens: outputLimit(input),
    messages: [
      { role: "user", content: input.check === "tools" ? toolPrompt : prompt },
    ],
    stream: input.check === "streaming",
    ...(input.check === "tools"
      ? {
          tools: [{ type: "function", function: tool }],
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
      body.max_completion_tokens = outputLimit(input)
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
  const result = object(await send(() => postJson(url, headers, body, signal)))
  const choice = object(array(result.choices)[0])
  const message = object(choice.message)
  requireResult(
    input.check === "tools"
      ? array(message.tool_calls).some((value) => {
          const fn = object(object(value).function)
          return toolCall(fn.name, fn.arguments)
        })
      : text(message.content) &&
          (choice.finish_reason === "stop" || choice.finish_reason === "length")
  )
}
