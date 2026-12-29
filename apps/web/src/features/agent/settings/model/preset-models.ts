import type { CatalogModel } from "../api/model-api"

// 仅维护项目目录中的模型，能力依据对应服务商文档，未知项留空。实际启用仍需通过服务端调用验证。
export const PRESET_MODELS: Record<string, CatalogModel[]> = {
  // https://api-docs.deepseek.com/quick_start/pricing/ 和 https://api-docs.deepseek.com/guides/kv_cache/
  deepseek: [
    {
      modelId: "deepseek-flash",
      name: "DeepSeek V4.1 Flash",
      config: {
        capabilities: {
          tools: true,
          vision: true,
          reasoning: true,
          structuredOutput: true,
          promptCache: true,
        },
      },
    },
    {
      modelId: "deepseek-v4-pro",
      name: "DeepSeek V4 Pro",
      config: {
        capabilities: {
          tools: true,
          vision: false,
          reasoning: true,
          structuredOutput: true,
          promptCache: true,
        },
      },
    },
  ],
  // https://developers.openai.com/api/docs/models/gpt-5.4
  openai: [
    {
      modelId: "gpt-5.4",
      name: "GPT-5.4",
      config: {
        capabilities: {
          tools: true,
          vision: true,
          reasoning: true,
          structuredOutput: true,
          promptCache: true,
        },
      },
    },
  ],
  // https://platform.claude.com/docs/en/models/overview
  anthropic: [
    { modelId: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", config: {} },
    { modelId: "claude-opus-5-5", name: "Claude Opus 5.5", config: {} },
    { modelId: "claude-haiku-5-5", name: "Claude Haiku 5.5", config: {} },
  ],
  // https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash
  gemini: [
    {
      modelId: "gemini-2.5-flash",
      name: "Gemini 2.5 Flash",
      config: {
        capabilities: {
          tools: true,
          vision: true,
          reasoning: true,
          structuredOutput: true,
          promptCache: true,
        },
      },
    },
  ],
}
