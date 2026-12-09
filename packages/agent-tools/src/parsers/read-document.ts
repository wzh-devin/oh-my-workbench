import { createHash } from "node:crypto"
import {
  OFFICE_FILE_KIND,
  OFFICE_LIMITS,
  OFFICE_PARSE_MODE,
  OFFICE_WARNING,
} from "../enums.ts"
import {
  type createOfficeParserRegistry,
  resolveOfficeFileKind,
  type OfficeParseOptions,
} from "./office-parsers.ts"
import { paginateOfficeResult } from "./office-pagination.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

/** Parses the selected Office/PDF range and returns one content-bound page. */
export async function readDocument(
  storage: WorkspaceStorageClient,
  registry: ReturnType<typeof createOfficeParserRegistry>,
  params: Partial<OfficeParseOptions> & {
    path: string
    pageBytes?: number
    cursor?: string
  },
  version: string,
  signal?: AbortSignal
) {
  // 字段类型、长度与数值范围由 Pi 的工具 Schema 统一校验。
  const kind = resolveOfficeFileKind(params.path)
  if (!kind) throw new Error("仅支持 .docx、.xlsx、.pptx、.pdf 文档")
  if (
    (params.sheet !== undefined || params.rowRange !== undefined) &&
    kind !== OFFICE_FILE_KIND.XLSX
  )
    throw new Error("sheet/rowRange 仅适用于 xlsx")
  if (
    params.pageRange !== undefined &&
    kind !== OFFICE_FILE_KIND.PDF &&
    kind !== OFFICE_FILE_KIND.PPTX
  )
    throw new Error("pageRange 仅适用于 pptx/pdf")
  if (
    params.rowRange !== undefined &&
    (params.sheet === undefined || params.mode === OFFICE_PARSE_MODE.OUTLINE)
  )
    throw new Error("rowRange 需要指定 sheet 并使用 content 模式")
  const options: OfficeParseOptions = {
    path: params.path,
    mode: params.mode ?? OFFICE_PARSE_MODE.CONTENT,
    sheet: params.sheet,
    pageRange: params.pageRange,
    rowRange: params.rowRange,
  }
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(OFFICE_LIMITS.PARSE_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const { bytes } = await storage.readFileBytes(
    options.path,
    combined,
    OFFICE_LIMITS.FILE_BYTES,
    version
  )
  combined.throwIfAborted()
  const fileHash = createHash("sha256").update(bytes).digest("hex")
  const result = await registry.get(kind)!.parse(bytes, options, combined)
  combined.throwIfAborted()
  // 策略是受信任的类型化代码；仅拦截旧截断实现与超出资源预算的输出。
  if (
    ("truncated" in result && result.truncated) ||
    Buffer.byteLength(result.text) > OFFICE_LIMITS.TEXT_BYTES
  )
    throw new Error("解析器未返回符合完整性契约的结果，拒绝输出部分内容")
  result.warnings = [...new Set([OFFICE_WARNING.TEXT_ONLY, ...result.warnings])]
  return paginateOfficeResult(
    fileHash,
    result,
    options,
    params.pageBytes ?? OFFICE_LIMITS.PAGE_BYTES,
    params.cursor
  )
}
