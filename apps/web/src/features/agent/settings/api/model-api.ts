import { z } from "zod"

const id = z.string().regex(/^[1-9]\d*$/)
const config = z.record(z.string(), z.unknown())
const provider = z.object({
  id,
  presetId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  credentialConfigured: z.boolean(),
  version: z.number().int().positive(),
  configRevision: z.number().int().positive(),
})
const providerDetail = provider.extend({ config, validation: config })
const pollAfterMs = z.number().int().min(1).max(60_000)
const codexDevice = z.object({
  flowId: z.string().min(1),
  userCode: z.string().min(1),
  verificationUrl: z.literal("https://auth.openai.com/codex/device"),
  pollAfterMs,
})
const codexLogin = z.union([
  z.object({ provider: providerDetail }),
  z.object({ pollAfterMs }),
])
const capabilityFlags = {
  streaming: z.boolean().nullish(),
  tools: z.boolean().nullish(),
  vision: z.boolean().nullish(),
  reasoning: z.boolean().nullish(),
  parallelTools: z.boolean().nullish(),
  structuredOutput: z.boolean().nullish(),
  promptCache: z.boolean().nullish(),
}
const model = z.object({
  id,
  providerId: id,
  modelId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  version: z.number().int().positive(),
  configRevision: z.number().int().positive(),
  contextWindow: z.number().int().positive().optional(),
  capabilities: z.object(capabilityFlags).optional(),
  status: z.enum([
    "ready",
    "disabled",
    "incomplete",
    "unverified",
    "needs_retest",
    "failed",
  ]),
})
// 保留目录的协议参数和扩展字段，避免编辑一项能力时丢失其他配置。
const modelConfig = z.looseObject({
  limits: z
    .looseObject({
      context: z.number().int().positive().nullish(),
      output: z.number().int().positive().nullish(),
    })
    .nullish(),
  capabilities: z
    .looseObject({
      ...capabilityFlags,
      reasoningEfforts: z.array(z.string()).nullish(),
    })
    .nullish(),
  modalities: z.looseObject({ input: z.array(z.string()).nullish() }).nullish(),
})
const modelDetail = model.extend({
  config: modelConfig,
  validation: config,
  reasoning: z
    .object({
      levels: z.array(z.string()),
      defaultLevel: z.string(),
    })
    .optional(),
})
const catalog = z.object({
  modelId: z.string(),
  name: z.string(),
  config: modelConfig,
})
const testResult = z.object({
  adapterRevision: z.string(),
  verificationToken: z.string().optional(),
  checks: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      testedAt: z.string(),
      message: z.string().optional(),
    })
  ),
})
export type Provider = z.infer<typeof provider>
export type ProviderDetail = z.infer<typeof providerDetail>
export type CodexDevice = z.infer<typeof codexDevice>
export type Model = z.infer<typeof model>
export type ModelDetail = z.infer<typeof modelDetail>
export type CatalogModel = z.infer<typeof catalog>
export type Config = z.infer<typeof config>
export type Credential = {
  operation: "keep" | "replace" | "clear"
  apiKey?: string
}

type ProviderInput = {
  presetId: string
  name: string
  enabled: boolean
  config: Config
}
type ModelInput = {
  providerId: string
  modelId: string
  name: string
  enabled: boolean
}

export type WorkspaceProviderInput = ProviderInput & {
  id?: string
  version?: number
  credential: Credential
}
export type WorkspaceModelInput = Omit<ModelInput, "providerId"> & {
  id?: string
  version?: number
  config?: z.infer<typeof modelConfig>
  checks: string[]
  verify?: boolean
}

/** 所有模型数据来自 API；边界验证信封与字符串 ID，凭据仅随显式操作发送。 */
async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  body?: unknown
): Promise<T> {
  const response = await fetch(`/api/agent${path}`, {
    method: body === undefined ? "GET" : "POST",
    signal,
    credentials: "same-origin",
    cache: "no-store",
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  }).catch((error: unknown) => {
    if (signal.aborted) throw error
    throw new Error("连接模型服务失败，请重试", { cause: error })
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 501) throw new Error("此功能尚未开放")
    const error = z
      .object({ message: z.string().min(1).max(200) })
      .safeParse(payload)
    throw new Error(
      error.success
        ? error.data.message
        : response.status === 409
          ? "模型配置已变化或重复，请重新加载后重试"
          : "模型服务暂不可用，请重试"
    )
  }
  const parsed = z
    .object({ code: z.literal(0), data: schema })
    .safeParse(payload)
  if (!parsed.success) throw new Error("模型配置响应格式错误，请重试")
  return parsed.data.data
}

export const modelApi = {
  startCodexLogin: (
    input: { name: string; id?: string; version?: number },
    signal: AbortSignal
  ) => request("/providers/codex/start", codexDevice, signal, input),
  pollCodexLogin: (flowId: string, signal: AbortSignal) =>
    request("/providers/codex/poll", codexLogin, signal, { flowId }),
  /** 手动刷新跳过公开目录缓存，初次浏览复用缓存。 */
  workspaceCatalog: (
    provider: WorkspaceProviderInput,
    signal: AbortSignal,
    refresh = false
  ) =>
    request(
      refresh ? "/providers/catalog?refresh=true" : "/providers/catalog",
      z.array(catalog),
      signal,
      provider
    ),
  testWorkspaceModel: (
    provider: WorkspaceProviderInput,
    model: WorkspaceModelInput,
    signal: AbortSignal
  ) =>
    request("/providers/test-model", testResult, signal, { provider, model }),
  saveWorkspace: (
    provider: WorkspaceProviderInput,
    models: WorkspaceModelInput[],
    removed: { id: string; version: number }[],
    signal: AbortSignal
  ) =>
    request(
      "/providers/workspace",
      z.object({ provider: providerDetail, models: z.array(modelDetail) }),
      signal,
      { provider, models, removed }
    ),
  providers: async (signal: AbortSignal) => {
    const records = await request("/providers", z.array(provider), signal)
    // 列表摘要没有 URL/连接检查，读取已有详情接口以保留页面原有内容。
    return Promise.all(
      records.map((record) =>
        request(
          `/providers/${encodeURIComponent(record.id)}`,
          providerDetail,
          signal
        )
      )
    )
  },
  models: (signal: AbortSignal) => request("/models", z.array(model), signal),
  provider: (id: string, signal: AbortSignal) =>
    request(`/providers/${encodeURIComponent(id)}`, providerDetail, signal),
  model: (id: string, signal: AbortSignal) =>
    request(`/models/${encodeURIComponent(id)}`, modelDetail, signal),
  saveProvider: (
    input: ProviderInput,
    credential: Credential,
    signal: AbortSignal
  ) =>
    request("/providers/save", providerDetail, signal, {
      ...input,
      credential,
    }),
  updateProvider: (
    record: Provider,
    patch: ProviderInput,
    credential: Credential,
    signal: AbortSignal
  ) =>
    request("/providers/update", providerDetail, signal, {
      id: record.id,
      version: record.version,
      patch,
      credential,
    }),
  saveModel: (
    input: ModelInput,
    config: Config,
    verificationToken: string,
    signal: AbortSignal
  ) =>
    request("/models/save", modelDetail, signal, {
      ...input,
      config,
      verificationToken,
    }),
  updateModel: (
    record: Model,
    patch: ModelInput,
    verificationToken: string | undefined,
    signal: AbortSignal
  ) =>
    request("/models/update", modelDetail, signal, {
      id: record.id,
      version: record.version,
      patch,
      verificationToken,
    }),
  remove: (
    kind: "provider" | "model",
    record: { id: string; version: number },
    signal: AbortSignal
  ) =>
    request(`/${kind}s/deleteBatch`, z.null(), signal, {
      items: [{ id: record.id, version: record.version }],
    }),
  catalog: (providerId: string, signal: AbortSignal) =>
    request(
      `/providers/${encodeURIComponent(providerId)}/models`,
      z.array(catalog),
      signal
    ),
  testProvider: (
    config: Config,
    credential: Credential,
    record: Provider | undefined,
    signal: AbortSignal
  ) =>
    request("/providers/test", testResult, signal, {
      config,
      credential,
      ...(record ? { id: record.id, version: record.version } : {}),
    }),
  testModel: (
    input: ModelInput,
    config: Config,
    record: Model | undefined,
    signal: AbortSignal,
    checks: string[] = ["generation"]
  ) =>
    request("/models/test", testResult, signal, {
      providerId: input.providerId,
      modelId: input.modelId,
      config,
      checks,
      ...(record ? { id: record.id, version: record.version } : {}),
    }),
}
