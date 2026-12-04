import { parentPort, workerData } from "node:worker_threads"
import {
  OFFICE_FILE_KIND,
  OFFICE_WORKER_MESSAGE,
  type OfficeFileKind,
} from "../enums.ts"
import { parseOoxml } from "./ooxml-parsers.ts"
import type { OfficeParseOptions } from "./office-parsers.ts"

const input = workerData as {
  kind: OfficeFileKind
  bytes: Uint8Array
  options: OfficeParseOptions
}

// 只接收主线程传来的字节，不接收文件句柄、存储凭据或网络端点。
try {
  const result =
    input.kind === OFFICE_FILE_KIND.PDF
      ? await (
          await import("./pdf-parser.ts")
        ).parsePdf(input.bytes, input.options)
      : await parseOoxml(input.kind, input.bytes, input.options)
  parentPort!.postMessage({ type: OFFICE_WORKER_MESSAGE.RESULT, result })
} catch (error) {
  parentPort!.postMessage({
    type: OFFICE_WORKER_MESSAGE.ERROR,
    message: error instanceof Error ? error.message : "文档解析失败",
  })
}
