import { Worker } from "node:worker_threads"
import {
  OFFICE_FILE_KIND,
  OFFICE_WORKER_MESSAGE,
  OFFICE_LIMITS,
  type OfficeFileKind,
  type OfficeParseMode,
  type OfficeWarning,
} from "../enums.ts"

/** 范围决定提取内容；分页由工具层处理，解析器不接受截断参数。 */
export type OfficeParseOptions = {
  path: string
  mode: OfficeParseMode
  sheet?: string
  pageRange?: string
  rowRange?: string
}

/** text 必须包含选定范围内的全部提取文本，无法完成时抛出错误。 */
export type OfficeParseResult = {
  kind: OfficeFileKind
  text: string
  warnings: OfficeWarning[]
  summary: Record<string, number>
}

/** 格式策略只负责提取；注入的自定义策略是受信任代码，需自行遵守取消与完整性契约。 */
export interface OfficeParser {
  parse(
    bytes: Uint8Array,
    options: OfficeParseOptions,
    signal?: AbortSignal
  ): Promise<OfficeParseResult>
}

export type OfficeParserOverrides = Partial<
  Record<OfficeFileKind, OfficeParser>
>

/** 严格检查 1-based 闭区间，不纠正倒序、零值或越界输入。 */
export function parsePageRange(
  range: string | undefined,
  total: number
): { start: number; end: number } {
  if (range === undefined) return { start: 1, end: total }
  const match = /^(\d+)(?:-(\d+))?$/.exec(range.trim())
  const start = Number(match?.[1])
  const end = Number(match?.[2] ?? match?.[1])
  if (
    !match ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 1 ||
    end < start ||
    end > total
  ) {
    throw new Error(
      `无效范围 ${JSON.stringify(range)}：应为 1-${total} 内的页/行号或闭区间，且起点不大于终点`
    )
  }
  return { start, end }
}

let activeWorkers = 0

/** 扩展名仅用于策略路由，解析器仍校验文件实际结构。 */
export function resolveOfficeFileKind(path: string): OfficeFileKind | null {
  const extension = path.split(".").pop()?.toLowerCase()
  return (
    Object.values(OFFICE_FILE_KIND).find((kind) => kind === extension) ?? null
  )
}

/** 将 CPU/解压工作移出 Agent 事件循环，超时、取消或内存错误时终止 Worker。 */
async function parseInWorker(
  kind: OfficeFileKind,
  bytes: Uint8Array,
  options: OfficeParseOptions,
  signal?: AbortSignal
): Promise<OfficeParseResult> {
  signal?.throwIfAborted()
  if (bytes.byteLength > OFFICE_LIMITS.FILE_BYTES)
    throw new Error("文件超过 20 MiB 解析上限，未返回部分内容")
  if (activeWorkers >= OFFICE_LIMITS.CONCURRENT_PARSERS)
    throw new Error("文档解析器繁忙，请待当前解析完成后重试")
  activeWorkers++
  let worker: Worker | undefined
  try {
    worker = new Worker(new URL("./office-worker.ts", import.meta.url), {
      workerData: { kind, bytes, options },
      execArgv: ["--experimental-strip-types"],
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: OFFICE_LIMITS.WORKER_HEAP_MB },
      stdout: true,
      stderr: true,
    })
    // 第三方库日志不属于文档正文，避免混入工具协议；异常通过消息返回。
    worker.stdout?.resume()
    worker.stderr?.resume()
    return await new Promise<OfficeParseResult>((resolve, reject) => {
      const abort = () => reject(signal?.reason ?? new Error("文档解析已取消"))
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              "文档解析超过 30 秒，未返回部分内容；请缩小范围或转换文件后重试"
            )
          ),
        OFFICE_LIMITS.PARSE_TIMEOUT_MS
      )
      const clean = () => {
        clearTimeout(timer)
        signal?.removeEventListener("abort", abort)
      }
      signal?.addEventListener("abort", abort, { once: true })
      worker!.once("message", (message) => {
        clean()
        if (message.type === OFFICE_WORKER_MESSAGE.RESULT)
          resolve(message.result)
        else reject(new Error(message.message || "文档解析失败"))
      })
      worker!.once("error", (error) => {
        clean()
        reject(
          new Error(
            `文档解析进程失败，未返回部分内容：${error instanceof Error ? error.message : String(error)}`
          )
        )
      })
      worker!.once("exit", () => {
        clean()
        reject(new Error("文档解析进程提前退出，未返回部分内容"))
      })
      if (signal?.aborted) abort()
    })
  } finally {
    if (worker) await worker.terminate()
    activeWorkers--
  }
}

/** 复用格式策略注册表；内置策略统一隔离执行，自定义策略遵循同一完整结果契约。 */
export function createOfficeParserRegistry(
  overrides?: OfficeParserOverrides
): Map<OfficeFileKind, OfficeParser> {
  return new Map(
    Object.values(OFFICE_FILE_KIND).map((kind) => [
      kind,
      overrides?.[kind] ?? {
        parse: (bytes, options, signal) =>
          parseInWorker(kind, bytes, options, signal),
      },
    ])
  )
}
