import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto"
import { OFFICE_LIMITS, OFFICE_CURSOR } from "../enums.ts"
import type { OfficeParseOptions, OfficeParseResult } from "./office-parsers.ts"

const cursorKey = randomBytes(32)

type Cursor = { version: number; binding: string; offset: number }

/** 游标签名只用于防止位置误改；文件访问授权始终由工作区文件服务负责。 */
function sign(payload: string): string {
  return createHmac("sha256", cursorKey).update(payload).digest("hex")
}

/** 严格校验游标的编码、签名、版本及位置，不自动纠正损坏游标。 */
function readCursor(
  token: string | undefined,
  binding: string,
  text: string
): number {
  if (token === undefined) return 0
  try {
    if (
      token.length > OFFICE_LIMITS.CURSOR_CHARS ||
      !/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(token)
    )
      throw new Error()
    const [payload, signature] = token.split(".")
    if (
      !timingSafeEqual(
        Buffer.from(signature, "hex"),
        Buffer.from(sign(payload), "hex")
      )
    )
      throw new Error()
    const cursor = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as Cursor
    if (cursor.version !== OFFICE_CURSOR.VERSION || cursor.binding !== binding)
      throw new Error()
    if (
      !Number.isSafeInteger(cursor.offset) ||
      cursor.offset <= 0 ||
      cursor.offset >= text.length
    )
      throw new Error()
    return cursor.offset
  } catch {
    throw new Error(
      "续读游标无效、已失效或文件/读取范围发生变化，请移除 cursor 重新读取"
    )
  }
}

/** 每一页都保留可精确续读的位置；按码点边界分页，拼接 text 可还原完整提取文本。 */
export function paginateOfficeResult(
  fileHash: string,
  result: OfficeParseResult,
  options: OfficeParseOptions,
  pageBytes: number,
  cursor?: string
) {
  // 文件、选择范围与提取结果共同绑定，禁止跨版本拼接。
  const binding = createHash("sha256")
    .update(
      JSON.stringify([
        OFFICE_CURSOR.VERSION,
        fileHash,
        result.kind,
        options,
        result.warnings,
        result.summary,
      ])
    )
    .update(result.text)
    .digest("hex")
  const start = readCursor(cursor, binding, result.text)
  let end = start
  let bytes = 2 // JSON 字符串的引号。
  let lastNewline = start
  while (end < result.text.length) {
    const point = result.text.codePointAt(end)!
    const character = String.fromCodePoint(point)
    const size = Buffer.byteLength(JSON.stringify(character), "utf8") - 2
    if (bytes + size > pageBytes) break
    bytes += size
    end += character.length
    if (character === "\n") lastNewline = end
  }
  // 优先按完整行结束，单个超长行则连续分页，不丢弃任何字符。
  if (end < result.text.length && lastNewline > start + (end - start) / 2)
    end = lastNewline
  const hasMore = end < result.text.length
  let nextCursor: string | null = null
  if (hasMore) {
    const payload = Buffer.from(
      JSON.stringify({ version: OFFICE_CURSOR.VERSION, binding, offset: end })
    ).toString("base64url")
    nextCursor = `${payload}.${sign(payload)}`
  }
  return {
    source: { path: options.path, kind: result.kind, sha256: fileHash },
    selection: {
      mode: options.mode,
      sheet: options.sheet ?? null,
      pageRange: options.pageRange ?? null,
      rowRange: options.rowRange ?? null,
    },
    warnings: result.warnings,
    summary: result.summary,
    pagination: {
      offsetUnit: OFFICE_CURSOR.OFFSET_UNIT,
      start,
      end,
      total: result.text.length,
      hasMore,
      nextCursor,
      next: hasMore ? { ...options, pageBytes, cursor: nextCursor } : null,
    },
    text: result.text.slice(start, end),
  }
}
