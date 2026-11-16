import { parseConnection } from "./connection.ts"
import { TestFailure, toTestFailure } from "./errors.ts"
import { getProtocolAdapter } from "./protocols/registry.ts"
import { NotImplementedError } from "./types.ts"
import type {
  CatalogModel,
  ModelSnapshot,
  TestResult,
  ProviderSnapshot,
} from "./types.ts"

// 超时时间配置
const maxTestTimeoutMs = 110_000

export class ModelService {
  async listModels(
    _input: ProviderSnapshot,
    signal: AbortSignal
  ): Promise<CatalogModel[]> {
    signal.throwIfAborted()
    throw new NotImplementedError()
  }

  async testProvider(
    _input: ProviderSnapshot,
    signal: AbortSignal
  ): Promise<TestResult> {
    signal.throwIfAborted()
    let reversion = "unsupported:1"
    let deadline: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let failure: TestFailure | undefined

    try {
      const adapter = getProtocolAdapter(_input.protocol)
      reversion = adapter.revision

      const connection = parseConnection(_input)
      deadline = new AbortController()
      timer = setTimeout(
        () => {
          return deadline?.abort()
        },
        Math.min(connection.timeoutMs, maxTestTimeoutMs)
      )
      timer.unref()

      const requestSignal = AbortSignal.any([signal, deadline.signal])
      await adapter.testProvider(connection, requestSignal)
      requestSignal.throwIfAborted()
    } catch (error) {
      signal.throwIfAborted()
      if (deadline?.signal.aborted) {
        failure = new TestFailure("TIMEOUT")
      } else {
        failure = toTestFailure(error)
        if (!failure) throw error
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }

    signal.throwIfAborted()
    return {
      adapterRevision: reversion,
      checks: [
        {
          name: "connection",
          status: failure ? "failed" : "passed",
          testedAt: new Date().toISOString(),
          ...(failure
            ? {
                errorCode: failure.code,
                message: failure.message,
              }
            : {}),
        },
      ],
    }
  }

  async testModel(
    _input: ModelSnapshot,
    signal: AbortSignal
  ): Promise<TestResult> {
    signal.throwIfAborted()
    throw new NotImplementedError()
  }
}
