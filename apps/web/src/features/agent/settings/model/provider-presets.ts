import openai from "../assets/provider-icons/openai.svg"
import deepseek from "../assets/provider-icons/deepseek.svg"
import anthropic from "../assets/provider-icons/anthropic.svg"
import gemini from "../assets/provider-icons/gemini.svg"
import openrouter from "../assets/provider-icons/openrouter.svg"
import ollama from "../assets/provider-icons/ollama.svg"
import { PRESET_MODELS } from "./preset-models"

/**
 * 官方 Base URL；图标来源见 docs/apps/web/src/features/agent-settings/provider-icons/README.md。
 * limits 是该厂商模型的默认 token 上限（2026-12-14 按官方文档核对），新建官方连接时填入；
 * 模型窗口差异大的服务（Codex、OpenRouter、Ollama、自定义）不给默认值。
 */
export const PROVIDER_PRESETS = [
  // https://developers.openai.com/api/reference/overview
  {
    id: "openai",
    models: PRESET_MODELS.openai,
    docs: "https://developers.openai.com/api/docs/models/gpt-5.4",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    icon: openai,
    // https://developers.openai.com/api/docs/models/gpt-5.4
    limits: { context: 1_050_000, output: 128_000 },
  },
  {
    id: "codex",
    name: "Codex",
    protocol: "openai-codex-responses",
    baseUrl: "https://chatgpt.com/backend-api/codex",
    icon: openai,
  },
  // https://api-docs.deepseek.com/
  {
    id: "deepseek",
    models: PRESET_MODELS.deepseek,
    docs: "https://api-docs.deepseek.com/quick_start/pricing/",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com",
    icon: deepseek,
    // https://api-docs.deepseek.com/quick_start/pricing ("1M" taken as 1,000,000)
    limits: { context: 1_000_000, output: 393_216 },
  },
  // https://platform.claude.com/docs/en/api/overview
  {
    id: "anthropic",
    models: PRESET_MODELS.anthropic,
    docs: "https://platform.claude.com/docs/en/models/overview",
    name: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    icon: anthropic,
    // https://platform.claude.com/docs/en/models/overview
    limits: { context: 1_000_000, output: 128_000 },
  },
  // https://ai.google.dev/gemini-api/docs/quickstart
  {
    id: "gemini",
    models: PRESET_MODELS.gemini,
    docs: "https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash",
    name: "Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    icon: gemini,
    // https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash
    limits: { context: 1_048_576, output: 65_536 },
  },
  // https://openrouter.ai/docs/quickstart
  {
    id: "openrouter",
    docs: "https://openrouter.ai/models",
    name: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    icon: openrouter,
  },
  // https://docs.ollama.com/api/openai-compatibility
  {
    id: "ollama",
    name: "Ollama",
    protocol: "openai",
    baseUrl: "http://localhost:11434/v1",
    icon: ollama,
  },
  {
    id: "custom",
    name: "自定义",
    protocol: "openai",
    baseUrl: "",
    icon: undefined,
  },
] as const

export type ProviderPresetId = (typeof PROVIDER_PRESETS)[number]["id"]

export const PROTOCOLS = [
  { value: "openai", label: "OpenAI Chat Completions" },
  { value: "openai-responses", label: "OpenAI Responses" },
  { value: "anthropic", label: "Anthropic Messages" },
  { value: "gemini", label: "Gemini" },
  { value: "ollama", label: "Ollama" },
]
