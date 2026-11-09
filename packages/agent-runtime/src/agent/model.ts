import z from "zod"
import type { RuntimeModelConfig__Output } from "../generated/workbench/agent/v1/RuntimeModelConfig.ts"
import { ModelRuntime } from "@earendil-works/pi-coding-agent"

const modelConfigSchema = z.object({
  providerId: z.string().min(1),
  providerType: z.string().min(1),
  protocol: z.enum([
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
  ]),
  baseUrl: z.url({
    protocol: /^https?$/,
  }),
  apiKey: z.string().min(1),
  model: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    contextWindow: z.number().int().positive().optional(),
    maxTokens: z.number().int().positive().optional(),
    reasoning: z.boolean().optional(),
    input: z.array(z.enum(["text", "image"])).default([]),
  }),
})

// 创建模型
export async function createModel(input: RuntimeModelConfig__Output): Promise<{
    modelRuntime: ModelRuntime,
    model: NonNullable<ReturnType<ModelRuntime['getModel']>>
}> {
  const config = modelConfigSchema.parse(input)

  const modelRuntime = await ModelRuntime.create({
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  })

  const preset = modelRuntime.getModel(config.providerType, config.model.id)

  // shortcut: 未配置且不在内置目录的模型使用 Pi 默认预算，明确模型限制后在配置页覆盖。
  const contextWindow = config.model.contextWindow ?? preset?.contextWindow ?? 128_000
  const maxTokens = config.model.maxTokens ?? Math.min(preset?.maxTokens ?? 16_384, contextWindow)

  if (maxTokens > contextWindow) {
    throw new Error("最大Token不能超过上下文窗口")
  }

  const inputTypes: ("text" | "image")[] = config.model.input.length
    ? config.model.input
    : (preset?.input ?? ["text"])

  modelRuntime.registerProvider(config.providerId, {
    api: config.protocol,
    baseUrl: config.baseUrl,
    models: [
      {
        id: config.model.id,
        name: config.model.name,
        contextWindow,
        maxTokens,
        reasoning: config.model.reasoning ?? preset?.reasoning ?? false,
        input: inputTypes,
        compat: preset?.api === config.protocol ? preset.compat : undefined,
        // shortcut: 自定义模型未配置价格，接入计费统计时补齐。
        cost: preset?.cost ?? {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
        },
      },
    ],
  })

  await modelRuntime.setRuntimeApiKey(
    config.providerId,
    config.apiKey
  )

  const model = modelRuntime.getModel(
    config.providerId,
    config.model.id
  )

  if (!model) {
    throw new Error("模型注册失败")
  }

  return {
    modelRuntime,
    model
  }
}
