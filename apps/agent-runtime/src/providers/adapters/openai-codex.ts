import { readCatalog } from "../catalog.ts"
import { CODEX_PROTOCOL, codexHeaders } from "../codex.ts"
import { postStream } from "../http.ts"
import {
  endpoint,
  object,
  probePrompt,
  probeTool,
  probeToolPrompt,
  probeVisionDataUrl,
  probeVisionPrompt,
  requireResult,
  resolveParameters,
  text,
  toolCall,
} from "../protocol-utils.ts"
import type { ProviderAdapter } from "../types.ts"

const parameterMap = { reasoningEffort: "reasoning" } as const
const EFFORT_ORDER = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const

/** 将供应商目录中的推理档位标准化为 Pi Agent 支持的 6 档集合。 */
function normalizeEffort(
  value: unknown
): (typeof EFFORT_ORDER)[number] | undefined {
  if (typeof value !== "string") return undefined
  switch (value.trim().toLowerCase()) {
    case "none":
    case "off":
      return "off"
    case "minimal":
      return "minimal"
    case "low":
      return "low"
    case "medium":
      return "medium"
    case "high":
      return "high"
    case "xhigh":
      return "xhigh"
    default:
      return undefined
  }
}

/** 从 Codex `/models` 目录项中提取推理强度档位与默认值。 */
function extractCodexReasoningConfig(
  entry: Record<string, unknown>
): Record<string, unknown> | undefined {
  const rawLevels = Array.isArray(entry.supported_reasoning_levels)
    ? entry.supported_reasoning_levels
    : Array.isArray(entry.supported_reasoning_efforts)
      ? entry.supported_reasoning_efforts
      : undefined
  if (!rawLevels?.length) return undefined
  const found = new Set<(typeof EFFORT_ORDER)[number]>()
  for (const item of rawLevels) {
    const effort =
      typeof item === "string"
        ? normalizeEffort(item)
        : item && typeof item === "object"
          ? normalizeEffort((item as Record<string, unknown>).effort)
          : undefined
    if (effort) found.add(effort)
  }
  const levels = EFFORT_ORDER.filter((level) => found.has(level))
  if (!levels.length) return undefined
  const defaultRaw = normalizeEffort(entry.default_reasoning_level)
  const defaultLevel =
    defaultRaw && found.has(defaultRaw)
      ? defaultRaw
      : found.has("medium")
        ? "medium"
        : levels[0]
  return {
    capabilities: { reasoning: true, reasoningEfforts: levels },
    defaults: { reasoningEffort: defaultLevel },
  }
}

/** The Codex backend uses Responses-style SSE for every generation request. */
export const openaiCodexAdapter: ProviderAdapter = {
  revision: `${CODEX_PROTOCOL}:1`,
  piApi: CODEX_PROTOCOL,
  parameterMap,

  normalizeOptions(options) {
    if (options.reasoning === "off") {
      delete options.reasoning
    } else if (typeof options.reasoning === "string") {
      options.reasoning = { effort: options.reasoning }
    }
  },

  listModels(connection, signal) {
    const url = endpoint(connection.baseUrl, "models")
    // The catalog uses the Codex client version to select compatible models.
    url.searchParams.set("client_version", "0.173.0")
    return readCatalog(
      url,
      codexHeaders(connection),
      {
        field: "models",
        id: "slug",
        name: "display_name",
        protocol: CODEX_PROTOCOL,
        include: (entry) => entry.visibility === "list",
        extractConfig: extractCodexReasoningConfig,
      },
      signal
    )
  },

  async testProvider(connection, signal) {
    await openaiCodexAdapter.listModels(connection, signal)
  },

  async testModel(connection, input, signal) {
    const options = resolveParameters(input.config, parameterMap)
    openaiCodexAdapter.normalizeOptions?.(options)
    const tools = input.check === "tools"
    const vision = input.check === "vision"
    const body = {
      ...options,
      model: input.modelId,
      instructions: "Follow the user's request.",
      input: [
        {
          role: "user",
          content: vision
            ? [
                { type: "input_text", text: probeVisionPrompt },
                {
                  type: "input_image",
                  image_url: probeVisionDataUrl,
                  detail: "low",
                },
              ]
            : [
                {
                  type: "input_text",
                  text: tools ? probeToolPrompt : probePrompt,
                },
              ],
        },
      ],
      stream: true,
      store: false,
      include: ["reasoning.encrypted_content"],
      tool_choice: "auto",
      parallel_tool_calls: true,
      text: { verbosity: "low" },
      ...(tools
        ? {
            tools: [{ type: "function", ...probeTool, strict: null }],
          }
        : {}),
    }
    const headers = codexHeaders(connection)
    headers.set("Accept", "text/event-stream")
    headers.set("OpenAI-Beta", "responses=experimental")
    let completed = false
    let receivedDelta = false
    let receivedText = false
    let receivedTool = false
    await postStream(
      endpoint(connection.baseUrl, "responses"),
      headers,
      body,
      signal,
      "sse",
      (value) => {
        if (value === "[DONE]" || completed) return
        const event = object(value)
        requireResult(
          !["error", "response.failed", "response.incomplete"].includes(
            String(event.type)
          )
        )
        if (event.type === "response.output_text.delta")
          receivedDelta ||= text(event.delta)
        if (event.type === "response.output_text.done")
          receivedText ||= text(event.text)
        if (event.type === "response.output_item.done" && tools) {
          const item = object(event.item)
          receivedTool ||=
            item.type === "function_call" && toolCall(item.name, item.arguments)
        }
        if (
          event.type === "response.completed" ||
          event.type === "response.done"
        ) {
          // Codex can send a response ID without a separate status in the terminal event.
          const response = object(event.response)
          requireResult(
            response.status === "completed" ||
              (response.status == null && text(response.id))
          )
          completed = true
        }
      },
      // The Codex endpoint can omit Content-Type while still returning SSE.
      { allowMissingContentType: true }
    )
    requireResult(
      completed &&
        (tools
          ? receivedTool
          : receivedDelta || (input.check === "generation" && receivedText))
    )
  },
}
