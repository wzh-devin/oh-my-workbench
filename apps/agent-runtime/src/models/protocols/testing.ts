import { HttpError } from "../../shared/http.ts"
import { TestFailure } from "../errors.ts"

export type ModelCheck = "generation" | "streaming" | "tools"
export type ModelRequest = {
  modelId: string
  config: Record<string, unknown>
  check: ModelCheck
}
export const prompt = "Reply with the single word OK."
export const toolPrompt =
  "Call the connection_test tool with value OK. Do not answer with text."
export const tool = {
  name: "connection_test",
  description: "Return a connection test value. No side effects.",
  parameters: {
    type: "object",
    properties: { value: { type: "string", enum: ["OK"] } },
    required: ["value"],
    additionalProperties: false,
  },
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError("INVALID_RESPONSE")
  const result = value as Record<string, unknown>
  if (result.error) throw new HttpError("INVALID_RESPONSE")
  return result
}
export function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new HttpError("INVALID_RESPONSE")
  return value
}
export function text(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0
}
export function requireResult(valid: boolean): void {
  if (!valid) throw new HttpError("INVALID_RESPONSE")
}
export function toolCall(name: unknown, args: unknown): boolean {
  if (name !== tool.name) return false
  if (typeof args === "string") {
    try {
      args = JSON.parse(args) as unknown
    } catch {
      return false
    }
  }
  return (
    !!args &&
    typeof args === "object" &&
    !Array.isArray(args) &&
    Object.keys(args).length === 1 &&
    (args as Record<string, unknown>).value === "OK"
  )
}

// 仅映射明确支持的默认参数；拒绝不能解释的参数，避免“测试通过”却没使用配置。
export function parameters(
  input: ModelRequest,
  mapping: Record<string, string>
): Record<string, unknown> {
  const defaults = input.config.defaults ?? {}
  const options = input.config.providerOptions ?? {}
  if (
    !defaults ||
    typeof defaults !== "object" ||
    Array.isArray(defaults) ||
    !options ||
    typeof options !== "object" ||
    Array.isArray(options)
  )
    throw new TestFailure("INVALID_CONFIG")
  const result: Record<string, unknown> = { ...options }
  const reserved =
    /^(model|messages|input|contents|stream|tools|tool_choice|toolConfig|system|store|n|candidateCount|generationConfig|max_tokens|max_completion_tokens|max_output_tokens|options)$/
  if (Object.keys(result).some((key) => reserved.test(key)))
    throw new TestFailure("INVALID_CONFIG")
  for (const [key, value] of Object.entries(defaults)) {
    if (value === null) continue
    if (!mapping[key]) throw new TestFailure("INVALID_CONFIG")
    result[mapping[key]] = value
  }
  return result
}
export function outputLimit(input: ModelRequest): number {
  const defaults = input.config.defaults as Record<string, unknown> | undefined
  const limits = input.config.limits as Record<string, unknown> | undefined
  const values = [
    defaults?.maxOutputTokens,
    limits?.output,
    limits?.context,
  ].filter((value) => value != null)
  if (
    values.some(
      (value) =>
        typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0
    )
  )
    throw new TestFailure("INVALID_CONFIG")
  return Math.min(1024, ...(values as number[]))
}
