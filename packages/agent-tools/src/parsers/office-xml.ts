import { posix } from "node:path"
import { DOMParser, type Element, type Node } from "@xmldom/xmldom"
import type { ZipArchive } from "./zip-reader.ts"

export type XmlElement = Element

/** XML 必须严格可解析；禁止 DTD/自定义实体，不进行网络或文件实体解析。 */
export async function readXml(zip: ZipArchive, path: string): Promise<Element> {
  const text = await zip.readText(path)
  if (text === null) throw new Error(`文档缺少必要部件：${path}`)
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error(`文档部件 ${path} 包含不支持的 DTD/实体声明`)
  const document = new DOMParser({
    onError: () => {
      throw new Error(`文档部件 ${path} 的 XML 无效`)
    },
  }).parseFromString(text, "application/xml")
  if (!document.documentElement) throw new Error(`文档部件 ${path} 没有根节点`)
  return document.documentElement
}

/** 只遍历直接子元素，保持源文档顺序。 */
export function children(node: Node, name?: string): Element[] {
  return Array.from(node.childNodes ?? []).filter(
    (child): child is Element =>
      child.nodeType === 1 && (!name || (child as Element).localName === name)
  )
}

/** 使用局部名而非固定前缀，兼容合法的命名空间前缀变化。 */
export function descendants(node: Element, name: string): Element[] {
  return Array.from(node.getElementsByTagNameNS("*", name))
}

/** 普通属性按局部名读取；r:id 按关系命名空间识别，避免与数字 id 混淆。 */
export function attribute(node: Element, name: string): string {
  return (
    Array.from(node.attributes).find((item) =>
      name === "r:id"
        ? item.localName === "id" &&
          item.namespaceURI?.endsWith("/relationships")
        : item.localName === name
    )?.value ?? ""
  )
}

export type PartRelationship = {
  type: string
  target: string
  external: boolean
}

/** 解析包内关系并限制在 ZIP 命名空间；外部关系仅标记，绝不访问。 */
export async function relationships(
  zip: ZipArchive,
  part: string
): Promise<Map<string, PartRelationship>> {
  const relPath = part
    ? posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`)
    : "_rels/.rels"
  const result = new Map<string, PartRelationship>()
  if (!zip.listNames().includes(relPath)) return result
  const root = await readXml(zip, relPath)
  for (const rel of children(root, "Relationship")) {
    const id = attribute(rel, "Id")
    const target = attribute(rel, "Target")
    const type = attribute(rel, "Type")
    const external = attribute(rel, "TargetMode") === "External"
    if (!id || !target || !type || result.has(id))
      throw new Error(`文档关系 ${relPath} 无效或重复`)
    let resolved = target
    if (!external) {
      const decoded = decodeURIComponent(target)
      if (
        decoded.includes("\\") ||
        decoded.includes("\0") ||
        /[?#:]/.test(decoded)
      )
        throw new Error("文档内部关系路径无效")
      resolved = posix.normalize(
        decoded.startsWith("/")
          ? decoded.slice(1)
          : posix.join(posix.dirname(part), decoded)
      )
      if (
        resolved === ".." ||
        resolved.startsWith("../") ||
        !zip.listNames().includes(resolved)
      )
        throw new Error(`文档关系引用缺失或越界的部件：${resolved}`)
    }
    result.set(id, { type, target: resolved, external })
  }
  return result
}

/** 校验主部件的实际类型，避免仅凭扩展名读取错误的文档。 */
export async function mainPart(
  zip: ZipArchive,
  expected: string
): Promise<{ part: string; root: Element }> {
  await readXml(zip, "[Content_Types].xml")
  const rootRels = await relationships(zip, "")
  const entries = [...rootRels.values()].filter((rel) =>
    rel.type.endsWith("/officeDocument")
  )
  if (entries.length !== 1 || entries[0].external)
    throw new Error("Office 文档主部件关系无效")
  const root = await readXml(zip, entries[0].target)
  if (root.localName !== expected)
    throw new Error("文件扩展名与 Office 文档实际类型不一致")
  return { part: entries[0].target, root }
}

/** 提取段落内文本与换行/制表符，保留空白；删除修订由显式视图规则排除。 */
export function paragraphText(node: Node): string {
  if (node.nodeType !== 1) return ""
  const element = node as Element
  if (element.localName === "AlternateContent") {
    const branch =
      children(element, "Choice")[0] ?? children(element, "Fallback")[0]
    if (!branch) throw new Error("兼容内容没有可读取的分支")
    return paragraphText(branch)
  }
  if (["del", "moveFrom", "rPh"].includes(element.localName ?? "")) return ""
  if (element.localName === "t") return element.textContent ?? ""
  if (element.localName === "tab") return "\t"
  if (element.localName === "br" || element.localName === "cr") return "\n"
  if (element.localName === "noBreakHyphen") return "\u2011"
  if (element.localName === "softHyphen") return "\u00ad"
  return children(element).map(paragraphText).join("")
}
