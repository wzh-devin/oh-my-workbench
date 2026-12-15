import { parseConnection, validObject } from "./connection.ts"
import { TestFailure, toTestFailure } from "./errors.ts"
import { getProviderAdapter } from "./registry.ts"
import type {
  CatalogModel,
  ModelCheck,
  ModelSnapshot,
  ProviderSnapshot,
  TestResult,
} from "./types.ts"

const maxTestTimeoutMs = 110_000
const maxCatalogTimeoutMs = 25_000

export class ProviderProbeService {
  async listModels(
    input: ProviderSnapshot,
    signal: AbortSignal
  ): Promise<CatalogModel[]> {
    signal.throwIfAborted()
    const connection = parseConnection(input)
    const adapter = getProviderAdapter(input.protocol)
    const deadline = new AbortController()
    const timer = setTimeout(
      () => deadline.abort(),
      Math.min(connection.timeoutMs, maxCatalogTimeoutMs)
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
    input: ProviderSnapshot,
    signal: AbortSignal
  ): Promise<TestResult> {
    signal.throwIfAborted()
    let revision = "unsupported:1"
    let deadline: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let failure: TestFailure | undefined

    try {
      const adapter = getProviderAdapter(input.protocol)
      revision = adapter.revision

      const connection = parseConnection(input)
      deadline = new AbortController()
      timer = setTimeout(
        () => deadline?.abort(),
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
      adapterRevision: revision,
      checks: [
        {
          name: "connection",
          status: failure ? "failed" : "passed",
          testedAt: new Date().toISOString(),
          ...(failure
            ? { errorCode: failure.code, message: failure.message }
            : {}),
        },
      ],
    }
  }

  async testModel(
    input: ModelSnapshot,
    signal: AbortSignal
  ): Promise<TestResult> {
    signal.throwIfAborted()
    if (
      !input.modelId ||
      input.modelId.length > 255 ||
      /[\s\p{Cc}]/u.test(input.modelId) ||
      !input.checks.length ||
      input.checks.length > 4 ||
      new Set(input.checks).size !== input.checks.length ||
      input.checks.some(
        (check) =>
          !["generation", "streaming", "tools", "vision"].includes(check)
      )
    ) {
      throw new TestFailure("INVALID_CONFIG")
    }
    let config: Record<string, unknown>
    try {
      config = validObject(JSON.parse(input.configJson.toString("utf8")))
    } catch {
      throw new TestFailure("INVALID_CONFIG")
    }
    const protocol = config.protocol ?? input.provider.protocol
    if (typeof protocol !== "string") throw new TestFailure("INVALID_CONFIG")
    const adapter = getProviderAdapter(protocol)
    const providerConfig = validObject(
      JSON.parse(input.provider.configJson.toString("utf8"))
    )
    const connection = parseConnection({
      ...input.provider,
      protocol,
      configJson: Buffer.from(
        JSON.stringify({ ...providerConfig, defaultProtocol: protocol })
      ),
    })
    const checks: ModelCheck[] = [
      "generation",
      ...(input.checks.filter(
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
            { modelId: input.modelId, config, check },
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
