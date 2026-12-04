import type { Api } from "@mariozechner/pi-ai"
import type { ProviderConnection } from "./connection.ts"

export type ProviderSnapshot = {
  providerId: string
  configRevision: number
  protocol: string
  configJson: Buffer
  credentialsJson: Buffer
}

export type ModelSnapshot = {
  provider: ProviderSnapshot
  modelConfigId: string
  modelId: string
  configRevision: number
  configJson: Buffer
  checks: string[]
}

export type CatalogModel = {
  modelId: string
  name: string
  configJson: Buffer
}

export type ModelCheck = "generation" | "streaming" | "tools" | "vision"

export type ModelRequest = {
  modelId: string
  config: Record<string, unknown>
  check: ModelCheck
}

export type TestResult = {
  adapterRevision: string
  checks: {
    name: string
    status: string
    testedAt: string
    errorCode?: string
    message?: string
  }[]
}

/** 按 API 协议复用的单一策略接口，同时服务于模型探测与 Runtime 推理。 */
export interface ProviderAdapter {
  readonly revision: string
  readonly piApi: Api
  readonly parameterMap: Readonly<Record<string, string>>
  normalizeOptions?(options: Record<string, unknown>): void
  applyPayloadOptions?(
    body: Record<string, unknown>,
    options: Record<string, unknown>
  ): Record<string, unknown>
  resolvePiBaseUrl?(baseUrl: URL): string
  listModels(
    connection: ProviderConnection,
    signal: AbortSignal
  ): Promise<CatalogModel[]>
  testProvider(
    connection: ProviderConnection,
    signal: AbortSignal
  ): Promise<void>
  testModel(
    connection: ProviderConnection,
    input: ModelRequest,
    signal: AbortSignal
  ): Promise<void>
}
