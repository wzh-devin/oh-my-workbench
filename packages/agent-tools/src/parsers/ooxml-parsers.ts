import {
  OFFICE_FILE_KIND,
  OFFICE_CELL_TYPE,
  OFFICE_PARSE_MODE,
  OFFICE_WARNING,
  type OfficeFileKind,
  type OfficeWarning,
} from "../enums.ts"
import { OFFICE_LIMITS } from "../enums.ts"
import {
  parsePageRange,
  type OfficeParseOptions,
  type OfficeParseResult,
} from "./office-parsers.ts"
import {
  attribute,
  children,
  descendants,
  mainPart,
  paragraphText,
  readXml,
  relationships,
  type XmlElement,
} from "./office-xml.ts"
import { ZipArchive } from "./zip-reader.ts"

const cellTypes = new Set<string>(Object.values(OFFICE_CELL_TYPE))

/** 按块累积完整文本，达到资源保护阈值即拒绝整个结果。 */
export class DocumentText {
  private parts: string[] = []
  private bytes = 0

  add(text: string): void {
    this.bytes += Buffer.byteLength(text, "utf8")
    if (this.bytes > OFFICE_LIMITS.TEXT_BYTES)
      throw new Error(
        "提取文本超过 32 MiB 处理上限，请缩小页/行/Sheet 范围；未返回部分内容"
      )
    this.parts.push(text)
  }

  value(): string {
    return this.parts.join("")
  }
}

/** 识别无法通过普通文本表示的内容，不将文本提取完成误报为文档信息完整。 */
function inspectContent(root: XmlElement, warnings: Set<OfficeWarning>): void {
  if (
    [
      "drawing",
      "pict",
      "object",
      "graphicFrame",
      "pic",
      "oMath",
      "oMathPara",
    ].some((name) => descendants(root, name).length > 0)
  )
    warnings.add(OFFICE_WARNING.VISUAL_CONTENT)
  if (
    ["ins", "del", "moveFrom", "moveTo"].some(
      (name) => descendants(root, name).length > 0
    )
  )
    warnings.add(OFFICE_WARNING.REVISIONS)
  if (
    ["altChunk", "subDoc", "sym"].some(
      (name) => descendants(root, name).length > 0
    )
  )
    throw new Error(
      "文档包含尚不支持的嵌入正文或符号编码，请先转换文档；未返回部分内容"
    )
}

/** Word 接受插入/排除删除，按正文树顺序输出段落和表格，并读取附属文本部件。 */
async function parseDocx(
  zip: ZipArchive,
  options: OfficeParseOptions,
  warnings: Set<OfficeWarning>
): Promise<OfficeParseResult> {
  const { part, root } = await mainPart(zip, "document")
  const body = children(root, "body")[0]
  if (!body) throw new Error("Word 文档缺少正文")
  const text = new DocumentText()
  const headings = new DocumentText()
  let paragraphCount = 0
  let headingCount = 0
  let tableCount = 0

  // 树遍历只消费一次段落；不再次展开其子节点，避免表格/文本框内容重复。
  function walk(node: XmlElement): void {
    const name = node.localName
    if (name === "del" || name === "moveFrom") return
    if (name === "AlternateContent") {
      const branch =
        children(node, "Choice")[0] ?? children(node, "Fallback")[0]
      if (!branch) throw new Error("Word 兼容内容没有可读取的分支")
      walk(branch)
      return
    }
    if (name === "p") {
      paragraphCount++
      const content = paragraphText(node)
      const style = descendants(node, "pStyle")[0]
      const outline = descendants(node, "outlineLvl")[0]
      const match = style
        ? /^Heading([1-9])$/i.exec(attribute(style, "val"))
        : null
      const level = match
        ? Number(match[1])
        : outline
          ? Number(attribute(outline, "val")) + 1
          : 0
      if (level > 0 && level <= 9) {
        headingCount++
        headings.add(`${"#".repeat(Math.min(level, 6))} ${content}\n`)
      }
      text.add(content + "\n")
      return
    }
    if (name === "tbl") {
      tableCount++
      text.add(`\n[表格 ${tableCount}]\n`)
    }
    for (const child of children(node)) walk(child)
    if (name === "tc") text.add("\t")
    if (name === "tr" || name === "tbl") text.add("\n")
  }

  inspectContent(root, warnings)
  walk(body)
  if (options.mode === OFFICE_PARSE_MODE.CONTENT) {
    const seen = new Set<string>()
    for (const rel of (await relationships(zip, part)).values()) {
      if (
        rel.external ||
        !/\/(header|footer|footnotes|endnotes|comments)$/.test(rel.type) ||
        seen.has(rel.target)
      )
        continue
      seen.add(rel.target)
      const auxiliary = await readXml(zip, rel.target)
      inspectContent(auxiliary, warnings)
      warnings.add(OFFICE_WARNING.AUXILIARY_CONTENT)
      text.add(`\n[附属文本：${rel.target}]\n`)
      walk(auxiliary)
    }
  }
  return {
    kind: OFFICE_FILE_KIND.DOCX,
    text:
      options.mode === OFFICE_PARSE_MODE.OUTLINE
        ? `段落：${paragraphCount}；表格：${tableCount}；识别到的标题：${headingCount}\n${headings.value()}`
        : text.value(),
    warnings: [...warnings],
    summary: { paragraphCount, tableCount, headingCount },
  }
}

/** Excel 保留稀疏坐标和原始值，使用逐行 JSON 防止分隔符、空白和超宽表格破坏数据。 */
async function parseXlsx(
  zip: ZipArchive,
  options: OfficeParseOptions,
  warnings: Set<OfficeWarning>
): Promise<OfficeParseResult> {
  const { part, root } = await mainPart(zip, "workbook")
  const rels = await relationships(zip, part)
  const sheets = descendants(root, "sheet")
  const selected =
    options.sheet === undefined
      ? sheets
      : (() => {
          const named =
            sheets.find(
              (sheet) => attribute(sheet, "name") === options.sheet
            ) ??
            sheets.find(
              (sheet) =>
                attribute(sheet, "name").toLowerCase() ===
                options.sheet!.toLowerCase()
            )
          const indexed = /^[1-9]\d*$/.test(options.sheet!)
            ? sheets[Number(options.sheet) - 1]
            : undefined
          return named || indexed ? [named ?? indexed!] : []
        })()
  if (options.sheet !== undefined && selected.length === 0)
    throw new Error("未找到指定 Sheet，请先使用 outline 查看工作簿目录")
  if (options.rowRange !== undefined && selected.length !== 1)
    throw new Error("rowRange 必须同时指定唯一 Sheet")
  const text = new DocumentText()
  warnings.add(OFFICE_WARNING.SPREADSHEET_VALUES)
  const shared: string[] = []
  const sharedPart = [...rels.values()].find((rel) =>
    rel.type.endsWith("/sharedStrings")
  )
  if (
    sharedPart &&
    !sharedPart.external &&
    options.mode === OFFICE_PARSE_MODE.CONTENT
  ) {
    for (const item of children(await readXml(zip, sharedPart.target), "si"))
      shared.push(paragraphText(item))
  }
  if (options.mode === OFFICE_PARSE_MODE.CONTENT) {
    const properties = children(root, "workbookPr")[0]
    text.add(
      JSON.stringify({
        date1904: (properties && attribute(properties, "date1904")) || "0",
      }) + "\n"
    )
    const stylesPart = [...rels.values()].find((rel) =>
      rel.type.endsWith("/styles")
    )
    if (stylesPart && !stylesPart.external) {
      const styles = await readXml(zip, stylesPart.target)
      for (const format of descendants(styles, "numFmt"))
        text.add(
          JSON.stringify({
            numFmtId: attribute(format, "numFmtId"),
            formatCode: attribute(format, "formatCode"),
          }) + "\n"
        )
      const cellXfs = children(styles, "cellXfs")[0]
      if (cellXfs)
        children(cellXfs, "xf").forEach((style, index) =>
          text.add(
            JSON.stringify({
              style: index,
              numFmtId: attribute(style, "numFmtId"),
            }) + "\n"
          )
        )
    }
  }
  let rowCount = 0
  let cellCount = 0
  for (const sheet of selected) {
    const rel = rels.get(attribute(sheet, "r:id"))
    if (!rel || rel.external || !rel.type.endsWith("/worksheet"))
      throw new Error("工作簿包含缺失或不支持的工作表类型，未返回部分内容")
    const worksheet = await readXml(zip, rel.target)
    inspectContent(worksheet, warnings)
    const rows = descendants(worksheet, "row")
    let lastRow = 0
    const numbered = rows.map((row) => {
      const number = attribute(row, "r")
        ? Number(attribute(row, "r"))
        : lastRow + 1
      if (!Number.isInteger(number) || number <= lastRow || number > 1048576)
        throw new Error("工作表行号无效、重复或乱序")
      lastRow = number
      return { row, number }
    })
    const name = attribute(sheet, "name")
    if (options.mode === OFFICE_PARSE_MODE.OUTLINE) {
      text.add(
        JSON.stringify({
          sheet: name,
          index: sheets.indexOf(sheet) + 1,
          state: attribute(sheet, "state") || "visible",
          storedRows: rows.length,
          lastRow,
        }) + "\n"
      )
      continue
    }
    const range = parsePageRange(options.rowRange, lastRow)
    text.add(
      JSON.stringify({
        sheet: name,
        state: attribute(sheet, "state") || "visible",
        rowRange: range,
      }) + "\n"
    )
    for (const { row, number } of numbered) {
      if (number < range.start || number > range.end) continue
      const cells = []
      const addresses = new Set<string>()
      for (const cell of children(row, "c")) {
        const address = attribute(cell, "r")
        const match = /^([A-Z]{1,3})([1-9]\d*)$/.exec(address)
        const column =
          match?.[1]
            .split("")
            .reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0) ??
          0
        if (
          !match ||
          Number(match[2]) !== number ||
          column > 16384 ||
          addresses.has(address)
        )
          throw new Error("单元格地址缺失、无效或重复")
        addresses.add(address)
        const type = attribute(cell, "t") || OFFICE_CELL_TYPE.NUMBER
        if (!cellTypes.has(type)) throw new Error(`不支持的单元格类型：${type}`)
        const raw = children(cell, "v")[0]?.textContent ?? ""
        let value = raw
        if (type === OFFICE_CELL_TYPE.SHARED_STRING) {
          const index = Number(raw)
          if (
            !/^\d+$/.test(raw) ||
            !Number.isSafeInteger(index) ||
            index >= shared.length
          )
            throw new Error(`共享字符串索引无效：${address}`)
          value = shared[index]
        } else if (type === OFFICE_CELL_TYPE.INLINE_STRING)
          value = paragraphText(cell)
        const formula = children(cell, "f")[0]
        cells.push({
          address,
          type,
          value,
          style: attribute(cell, "s") || "0",
          ...(formula
            ? {
                formula: formula.textContent ?? "",
                formulaType: attribute(formula, "t"),
                sharedFormulaIndex: attribute(formula, "si"),
                formulaRange: attribute(formula, "ref"),
              }
            : {}),
        })
      }
      rowCount++
      cellCount += cells.length
      text.add(
        JSON.stringify({
          row: number,
          hidden: attribute(row, "hidden") || "0",
          cells,
        }) + "\n"
      )
    }
    for (const merge of descendants(worksheet, "mergeCell"))
      text.add(JSON.stringify({ mergedRange: attribute(merge, "ref") }) + "\n")
    for (const link of descendants(worksheet, "hyperlink"))
      text.add(
        JSON.stringify({
          hyperlinkCell: attribute(link, "ref"),
          location: attribute(link, "location"),
          relationshipId: attribute(link, "id"),
        }) + "\n"
      )
    // 批注是文档文本，不能在已读取的单元格之外静默丢弃。
    for (const auxiliary of (await relationships(zip, rel.target)).values()) {
      if (auxiliary.external || !auxiliary.type.endsWith("/comments")) continue
      warnings.add(OFFICE_WARNING.AUXILIARY_CONTENT)
      const comments = await readXml(zip, auxiliary.target)
      for (const comment of descendants(comments, "comment"))
        text.add(
          JSON.stringify({
            commentCell: attribute(comment, "ref"),
            text: paragraphText(comment),
          }) + "\n"
        )
    }
  }
  return {
    kind: OFFICE_FILE_KIND.XLSX,
    text: text.value(),
    warnings: [...warnings],
    summary: {
      sheetCount: sheets.length,
      selectedSheets: selected.length,
      rowCount,
      cellCount,
    },
  }
}

/** PowerPoint 依据 presentation 关系顺序读取页面及备注，绝不按文件名猜测顺序。 */
async function parsePptx(
  zip: ZipArchive,
  options: OfficeParseOptions,
  warnings: Set<OfficeWarning>
): Promise<OfficeParseResult> {
  const { part, root } = await mainPart(zip, "presentation")
  const rels = await relationships(zip, part)
  const slides = descendants(root, "sldId")
  const { start, end } = parsePageRange(options.pageRange, slides.length)
  const text = new DocumentText()
  for (let page = start; page <= end; page++) {
    const slideRel = rels.get(attribute(slides[page - 1], "r:id"))
    if (!slideRel || slideRel.external || !slideRel.type.endsWith("/slide"))
      throw new Error("幻灯片关系缺失或无效")
    const slide = await readXml(zip, slideRel.target)
    inspectContent(slide, warnings)
    const paragraphs = descendants(slide, "p")
    if (options.mode === OFFICE_PARSE_MODE.OUTLINE) {
      text.add(
        `第 ${page} 页：${paragraphs.length ? paragraphText(paragraphs[0]) : "（无文本标题）"}\n`
      )
      continue
    }
    text.add(`\n[第 ${page} 页]\n`)
    for (const paragraph of paragraphs)
      text.add(paragraphText(paragraph) + "\n")
    for (const note of (await relationships(zip, slideRel.target)).values()) {
      if (note.external || !note.type.endsWith("/notesSlide")) continue
      const notes = await readXml(zip, note.target)
      inspectContent(notes, warnings)
      warnings.add(OFFICE_WARNING.AUXILIARY_CONTENT)
      text.add(`[第 ${page} 页备注]\n`)
      for (const paragraph of descendants(notes, "p"))
        text.add(paragraphText(paragraph) + "\n")
    }
  }
  return {
    kind: OFFICE_FILE_KIND.PPTX,
    text: text.value(),
    warnings: [...warnings],
    summary: { pageCount: slides.length, startPage: start, endPage: end },
  }
}

/** OOXML 共享 ZIP 生命周期，失败不产出任何正文。 */
export async function parseOoxml(
  kind: OfficeFileKind,
  bytes: Uint8Array,
  options: OfficeParseOptions
): Promise<OfficeParseResult> {
  const zip = await ZipArchive.open(bytes)
  const warnings = new Set<OfficeWarning>([OFFICE_WARNING.TEXT_ONLY])
  try {
    if (
      zip
        .listNames()
        .some((name) => /\/(media|embeddings|charts|diagrams)\//.test(name))
    )
      warnings.add(OFFICE_WARNING.VISUAL_CONTENT)
    if (kind === OFFICE_FILE_KIND.DOCX)
      return await parseDocx(zip, options, warnings)
    if (kind === OFFICE_FILE_KIND.XLSX)
      return await parseXlsx(zip, options, warnings)
    if (kind === OFFICE_FILE_KIND.PPTX)
      return await parsePptx(zip, options, warnings)
    throw new Error("不支持的 OOXML 文档类型")
  } finally {
    zip.close()
  }
}
