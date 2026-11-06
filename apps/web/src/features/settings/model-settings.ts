import { z } from "zod"

export const MODEL_PROTOCOLS = [
  { value: "openai-completions", label: "Chat Completions" },
  { value: "openai-responses", label: "Responses" },
  { value: "anthropic-messages", label: "Anthropic Messages" },
] as const

export const MODEL_PROVIDER_TYPES = [
  {
    value: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    protocol: "openai-completions",
  },
  {
    value: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    protocol: "openai-responses",
  },
  {
    value: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    protocol: "anthropic-messages",
  },
  {
    value: "compatible",
    label: "自定义服务商",
    baseUrl: "",
    protocol: "openai-completions",
  },
] as const

/** Base URL 不携带凭据或参数，凭据仅通过单独的写入字段提交。 */
export const validModelBaseUrl = (value: string) => {
  try {
    const url = new URL(value)
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !value.includes("?") &&
      !value.includes("#") &&
      !/\p{Cc}/u.test(value) &&
      !["/chat/completions", "/responses", "/messages"].some((endpoint) =>
        url.pathname.replace(/\/+$/, "").endsWith(endpoint)
      )
    )
  } catch {
    return false
  }
}

export const modelSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1, "请输入模型 ID")
      .max(200, "模型 ID 最多 200 个字符")
      .regex(/^[^\s\p{Cc}]+$/u, "模型 ID 不能包含空白或控制字符"),
    name: z
      .string()
      .trim()
      .min(1, "请输入显示名称")
      .max(100, "显示名称最多 100 个字符")
      .regex(/^[^\p{Cc}]+$/u, "显示名称包含无效字符"),
  })
  .strict()

const providerFields = {
  id: z.string().regex(/^\d{0,19}$/, "服务商 ID 无效"),
  type: z.enum(["deepseek", "openai", "anthropic", "compatible"]),
  protocol: z
    .enum(["openai-completions", "openai-responses", "anthropic-messages"])
    .default("openai-completions"),
  name: z
    .string()
    .trim()
    .min(1, "请输入服务商名称")
    .max(80, "服务商名称最多 80 个字符")
    .regex(/^[^\p{Cc}]+$/u, "服务商名称包含无效字符"),
  baseUrl: z
    .string()
    .trim()
    .max(2048, "接口地址过长")
    .refine(validModelBaseUrl, "请输入不含凭据、参数或锚点的 HTTP(S) Base URL")
    .transform((value) => value.replace(/\/+$/, "")),
  enabled: z.boolean(),
  models: z
    .array(modelSchema)
    .max(100, "每个服务商最多配置 100 个模型")
    .refine(
      (models) =>
        new Set(models.map((model) => model.id)).size === models.length,
      "该模型 ID 已添加"
    ),
}
const apiKeySchema = z
  .string()
  .trim()
  .max(4096, "API Key 过长")
  .regex(/^[^\p{Cc}]*$/u, "API Key 包含无效字符")
export const providerDraftSchema = z.object({
  ...providerFields,
  apiKey: apiKeySchema.optional(),
})
const providerViewSchema = z
  .object({
    ...providerFields,
    id: z.string().regex(/^\d{1,19}$/),
    configured: z.boolean(),
  })
  .strict()
const selectionSchema = z
  .object({
    providerId: z.string().regex(/^\d{1,19}$/),
    modelId: z.string().min(1).max(200),
  })
  .strict()
const settingsSchema = z
  .object({
    providers: z.array(providerViewSchema).max(20),
    defaultModel: selectionSchema.nullable(),
    version: z.number().int().nonnegative(),
  })
  .strict()
  .refine(
    (setting) =>
      !setting.defaultModel ||
      setting.providers.some(
        (provider) =>
          provider.enabled &&
          provider.id === setting.defaultModel?.providerId &&
          provider.models.some(
            (model) => model.id === setting.defaultModel?.modelId
          )
      ),
    "默认模型配置无效"
  )
const inputSchema = z.object({
  providers: z.array(providerDraftSchema).max(20, "最多配置 20 个服务商"),
  defaultModel: selectionSchema.nullable(),
  version: z.number().int().nonnegative(),
})
export const connectionSchema = z.object({
  providerId: z
    .string()
    .regex(/^\d{1,19}$/)
    .optional(),
  type: providerDraftSchema.shape.type,
  protocol: providerFields.protocol,
  baseUrl: providerFields.baseUrl,
  apiKey: apiKeySchema.optional(),
})
const connectionResultSchema = z
  .object({ modelCount: z.number().int().nonnegative() })
  .strict()

export type Model = z.infer<typeof modelSchema>
export type ModelProvider = z.infer<typeof providerViewSchema>
export type ModelProviderDraft = z.infer<typeof providerDraftSchema>
export type ModelSelection = z.infer<typeof selectionSchema>
export type ModelSettings = z.infer<typeof settingsSchema>
export type ModelSettingsDraft = Omit<z.infer<typeof inputSchema>, "version">
export type ModelConnectionInput = z.infer<typeof connectionSchema>
export type ModelConnectionResult = z.infer<typeof connectionResultSchema>

export class ModelSettingsError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message)
  }
}

/** 只接受服务端的无密钥视图，写入草稿在请求前移除 configured 等响应字段。 */
const request = async <T>(
  method: "GET" | "PUT" | "POST",
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  body?: unknown
): Promise<T> => {
  const response = await fetch(`/api/settings/models${path}`, {
    method,
    signal,
    credentials: "same-origin",
    cache: "no-store",
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const failure = z
      .object({ message: z.string().min(1).max(200) })
      .safeParse(payload)
    throw new ModelSettingsError(
      failure.success ? failure.data.message : "模型配置暂不可用，请重试",
      response.status
    )
  }
  const parsed = z
    .object({ code: z.literal(0), data: schema })
    .safeParse(payload)
  if (!parsed.success) throw new Error("模型配置响应无效，请重试")
  return parsed.data.data
}

export const modelSettingsApi = {
  get: (signal: AbortSignal) => request("GET", "", settingsSchema, signal),
  save: (
    setting: ModelSettingsDraft & { version: number },
    signal: AbortSignal
  ) => request("PUT", "", settingsSchema, signal, inputSchema.parse(setting)),
  test: (input: ModelConnectionInput, signal: AbortSignal) =>
    request(
      "POST",
      "/test",
      connectionResultSchema,
      signal,
      connectionSchema.parse(input)
    ),
}
