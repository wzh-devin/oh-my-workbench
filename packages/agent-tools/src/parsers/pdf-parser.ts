import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"
import { createRequire } from "node:module"
import { dirname, join, sep } from "node:path"
import {
  OFFICE_FILE_KIND,
  OFFICE_PARSE_MODE,
  OFFICE_WARNING,
  type OfficeWarning,
} from "../enums.ts"
import { DocumentText } from "./ooxml-parsers.ts"
import {
  parsePageRange,
  type OfficeParseOptions,
  type OfficeParseResult,
} from "./office-parsers.ts"

/** PDF.js 处理压缩流、字体编码和真实页树；禁用字体渲染及外部资源获取。 */
export async function parsePdf(
  bytes: Uint8Array,
  options: OfficeParseOptions
): Promise<OfficeParseResult> {
  const assetRoot = dirname(
    createRequire(import.meta.url).resolve("pdfjs-dist/package.json")
  )
  const task = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    stopAtErrors: true,
    cMapUrl: join(assetRoot, "cmaps") + sep,
    standardFontDataUrl: join(assetRoot, "standard_fonts") + sep,
    verbosity: 0,
  })
  try {
    const document = await task.promise
    const { start, end } = parsePageRange(options.pageRange, document.numPages)
    const warnings = new Set<OfficeWarning>([
      OFFICE_WARNING.TEXT_ONLY,
      OFFICE_WARNING.PDF_ORDER,
    ])
    if (options.mode === OFFICE_PARSE_MODE.OUTLINE) {
      const text = new DocumentText()
      text.add(`PDF 共 ${document.numPages} 页；本次范围 ${start}-${end}\n`)
      const outline = await document.getOutline()
      // 目录标题完整保留；分页同样由工具层处理。
      function append(items: NonNullable<typeof outline>, depth: number): void {
        if (depth > 100) throw new Error("PDF 目录嵌套过深，未返回部分目录")
        for (const item of items) {
          text.add(`${"  ".repeat(depth)}${item.title}\n`)
          append(item.items, depth + 1)
        }
      }
      if (outline) append(outline, 0)
      return {
        kind: OFFICE_FILE_KIND.PDF,
        text: text.value(),
        warnings: [...warnings],
        summary: {
          pageCount: document.numPages,
          startPage: start,
          endPage: end,
        },
      }
    }
    const text = new DocumentText()
    let nonEmptyPages = 0
    for (let pageNumber = start; pageNumber <= end; pageNumber++) {
      const page = await document.getPage(pageNumber)
      try {
        const content = await page.getTextContent({
          disableNormalization: true,
        })
        text.add(`\n[第 ${pageNumber} 页]\n`)
        let hasText = false
        for (const item of content.items) {
          if (!("str" in item)) continue
          if (item.str.trim()) hasText = true
          text.add(item.str + (item.hasEOL ? "\n" : " "))
        }
        // 表单/注释可能承载正文之外的文字，明确作为独立区域输出。
        const annotations: unknown[] = await page.getAnnotations()
        for (const annotation of annotations) {
          if (!annotation || typeof annotation !== "object") continue
          const record = annotation as Record<string, unknown>
          const contents = record.contentsObj as { str?: unknown } | undefined
          for (const value of [contents?.str, record.fieldValue]) {
            if (typeof value === "string" && value) {
              text.add(`\n[注释/表单] ${value}\n`)
              hasText = true
              warnings.add(OFFICE_WARNING.AUXILIARY_CONTENT)
            }
          }
        }
        if (hasText) nonEmptyPages++
        else warnings.add(OFFICE_WARNING.EMPTY_PDF_PAGE)
      } finally {
        page.cleanup()
      }
    }
    if (nonEmptyPages === 0)
      throw new Error(
        "选定 PDF 页面没有可提取文本，可能为扫描件、空白页或不支持的字体编码；请进行 OCR 或查看原文件，未返回成功正文"
      )
    return {
      kind: OFFICE_FILE_KIND.PDF,
      text: text.value(),
      warnings: [...warnings],
      summary: {
        pageCount: document.numPages,
        startPage: start,
        endPage: end,
        nonEmptyPages,
      },
    }
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException")
      throw new Error("PDF 已加密，需要先提供解密后的文档", { cause: error })
    throw error
  } finally {
    await task.destroy()
  }
}
