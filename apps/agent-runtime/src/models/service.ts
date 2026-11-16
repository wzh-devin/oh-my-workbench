import { parseConnection, validObject } from "./connection.ts"
import { TestFailure, toTestFailure } from "./errors.ts"
import { getProtocolAdapter } from "./protocols/registry.ts"
import type { ModelCheck } from "./protocols/testing.ts"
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
    const connection = parseConnection(_input)
    const adapter = getProtocolAdapter(_input.protocol)
    const deadline = new AbortController()
    const timer = setTimeout(
      () => deadline.abort(),
      Math.min(connection.timeoutMs, 25_000)
    )
    timer.unref()
    try {
      const result = await adapter.listModels(
        connection,
        AbortSignal.any([signal, deadline.signal])
      )
      signal.throwIfAborted()
      if (deadline.signal.aborted) throw new TestFailure("TIMEOUT")
      return result
    } catch (error) {
      signal.throwIfAborted()
      if (deadline.signal.aborted) throw new TestFailure("TIMEOUT")
      throw toTestFailure(error) ?? error
    } finally {
      clearTimeout(timer)
    }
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
    if (
      !_input.modelId ||
      _input.modelId.length > 255 ||
      /[\s\p{Cc}]/u.test(_input.modelId) ||
      !_input.checks.length ||
      _input.checks.length > 3 ||
      new Set(_input.checks).size !== _input.checks.length ||
      _input.checks.some(
        (check) => !["generation", "streaming", "tools"].includes(check)
      )
    ) {
      throw new TestFailure("INVALID_CONFIG")
    }
    let config: Record<string, unknown>
    try {
      config = validObject(JSON.parse(_input.configJson.toString("utf8")))
    } catch {
      throw new TestFailure("INVALID_CONFIG")
    }
    const protocol = config.protocol ?? _input.provider.protocol
    if (typeof protocol !== "string") throw new TestFailure("INVALID_CONFIG")
    const adapter = getProtocolAdapter(protocol)
    const providerConfig = validObject(
      JSON.parse(_input.provider.configJson.toString("utf8"))
    )
    const connection = parseConnection({
      ..._input.provider,
      protocol,
      configJson: Buffer.from(
        JSON.stringify({ ...providerConfig, defaultProtocol: protocol })
      ),
    })
    const checks: ModelCheck[] = [
      "generation",
      ...(_input.checks.filter(
        (check) => check !== "generation"
      ) as ModelCheck[]),
    ]
    const deadline = new AbortController()
    const timer = setTimeout(
      () => deadline.abort(),
      Math.min(connection.timeoutMs, maxTestTimeoutMs)
    )
    timer.unref()
    const requestSignal = AbortSignal.any([signal, deadline.signal])
    const result: TestResult = { adapterRevision: adapter.revision, checks: [] }
    try {
      for (const check of checks) {
        let failure: TestFailure | undefined
        try {
          requestSignal.throwIfAborted()
          await adapter.testModel(
            connection,
            { modelId: _input.modelId, config, check },
            requestSignal
          )
          requestSignal.throwIfAborted()
        } catch (error) {
          signal.throwIfAborted()
          failure = deadline.signal.aborted
            ? new TestFailure("TIMEOUT")
            : toTestFailure(error)
          if (!failure) throw error
        }
        result.checks.push({
          name: check,
          status: failure ? "failed" : "passed",
          testedAt: new Date().toISOString(),
          ...(failure
            ? { errorCode: failure.code, message: failure.message }
            : {}),
        })
      }
      signal.throwIfAborted()
      return result
    } finally {
      clearTimeout(timer)
    }
  }
}
