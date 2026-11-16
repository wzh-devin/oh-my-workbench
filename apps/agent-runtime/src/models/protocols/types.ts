import type { ProviderConnection } from "../connection.ts"

/** 按 API 协议复用；供应商的地址和认证由 connection 提供。 */
export interface ProtocolAdapter {
  readonly revision: string
  testProvider(
    connection: ProviderConnection,
    signal: AbortSignal
  ): Promise<void>
}
