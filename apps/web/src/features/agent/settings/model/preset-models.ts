import type { CatalogModel } from "../api/model-api"

/** 项目维护的起始目录（2026-11-16 核对模型 ID）；仅供选入草稿，保存前仍须实际验证。token 上限继承服务商默认值。 */
const models: Record<string, string[]> = {
  // https://api-docs.deepseek.com/quick_start/pricing
  deepseek: ["deepseek-flash", "deepseek-v4-pro"],
  // https://developers.openai.com/api/docs/models/gpt-5.4
  openai: ["gpt-5.4"],
  // https://platform.claude.com/docs/en/models/overview
  anthropic: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
  // https://ai.google.dev/gemini-api/docs/models
  gemini: ["gemini-2.5-flash"],
}
export const presetModels = (presetId: string): CatalogModel[] =>
  (models[presetId] ?? []).map((modelId) => ({
    modelId,
    name: modelId,
    config: {},
  }))
