import type { CatalogModel } from "../types.ts"
import type { ModelRequest } from "./testing.ts"
import type { ProviderConnection } from "../connection.ts"

/** 按 API 协议复用；供应商的地址和认证由 connection 提供。 */
export interface ProtocolAdapter {
  readonly revision: string
  listModels(
    connection: ProviderConnection,
    signal: AbortSignal
  ): Promise<CatalogModel[]>
  testModel(
    connection: ProviderConnection,
    input: ModelRequest,
    signal: AbortSignal
  ): Promise<void>
  testProvider(
    connection: ProviderConnection,
    signal: AbortSignal
  ): Promise<void>
}
