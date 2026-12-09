export const WORKSPACE_LINK_ORIGIN = "https://workspace.local"
const LOCAL_PATH_PREFIX = "/__local__/"

export type ParsedFileLink = {
  /** 标准化后的路径（相对工作区路径或绝对路径）。 */
  path: string
  /** 仅文件名或简短显示路径。 */
  displayName: string
  /** 起始行号（解析自 #L10 或 #L10-L20）。 */
  line?: number
  /** 结束行号。 */
  endLine?: number
}

/** 解析 #L10 或 #L10-L20 行号锚点。 */
function parseLineRange(hash: string): { line?: number; endLine?: number } {
  const match = /^#L(\d+)(?:-L?(\d+))?$/i.exec(hash.trim())
  if (!match) return {}
  const line = Number.parseInt(match[1], 10)
  const endLine = match[2] ? Number.parseInt(match[2], 10) : undefined
  if (!Number.isFinite(line) || line <= 0) return {}
  return {
    line,
    endLine:
      endLine !== undefined && Number.isFinite(endLine) && endLine >= line
        ? endLine
        : undefined,
  }
}

/** 安全解码 URL 路径段，避免畸形百分号编码导致渲染报错。 */
function safeDecodePathname(pathname: string): string {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return pathname
  }
}

/**
 * 将 Markdown 中的 file:// 链接改写为内部占位域名，使其安全通过 rehype-sanitize 与 rehype-harden，
 * 同时保持 javascript:/data: 等危险协议继续被拦截。
 */
export function rewriteFileHref(rawHref: string): string {
  const trimmed = rawHref.trim()
  if (!trimmed) return rawHref
  if (!/^file:\/\//i.test(trimmed)) return rawHref
  try {
    const parsed = new URL(trimmed)
    const normalizedPath = parsed.pathname.replace(/^\/+/, "")
    if (!normalizedPath) return rawHref
    return `${WORKSPACE_LINK_ORIGIN}${LOCAL_PATH_PREFIX}${normalizedPath}${parsed.hash}`
  } catch {
    return rawHref
  }
}

/** 判断 href 是否属于工作区文件链接并提取结构化路径与行号信息。 */
export function parseWorkspaceFileHref(href?: string): ParsedFileLink | null {
  if (!href) return null
  const trimmed = href.trim()
  if (!trimmed || trimmed.startsWith("#")) return null

  if (/^(https?:|mailto:|tel:|ircs?:|xmpp:)/i.test(trimmed)) {
    if (!trimmed.startsWith(`${WORKSPACE_LINK_ORIGIN}/`)) return null
  }

  let pathname = ""
  let hash = ""

  if (trimmed.startsWith(`${WORKSPACE_LINK_ORIGIN}/`)) {
    try {
      const parsed = new URL(trimmed)
      hash = parsed.hash
      if (parsed.pathname.startsWith(LOCAL_PATH_PREFIX)) {
        pathname = `/${safeDecodePathname(parsed.pathname.slice(LOCAL_PATH_PREFIX.length))}`
      } else {
        pathname = safeDecodePathname(parsed.pathname.replace(/^\/+/, ""))
      }
    } catch {
      return null
    }
  } else if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      pathname = safeDecodePathname(parsed.pathname)
      hash = parsed.hash
    } catch {
      return null
    }
  } else if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    const hashIdx = trimmed.indexOf("#")
    const rawPath = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed
    hash = hashIdx >= 0 ? trimmed.slice(hashIdx) : ""
    pathname = safeDecodePathname(rawPath.replace(/^\.\//, ""))
  } else {
    return null
  }

  const normalized = pathname.replace(/\\/g, "/").replace(/\/{2,}/g, "/")
  if (!normalized || normalized === "/") return null

  const { line, endLine } = parseLineRange(hash)
  const displayName = normalized.split("/").pop() || normalized
  return {
    path: normalized,
    displayName,
    line,
    endLine,
  }
}

/** 规范化相对工作区路径，兼容 /workspace/ 前缀与 ./ 前缀。 */
export function toWorkspaceRelativePath(file: ParsedFileLink): string {
  return file.path
    .replace(/^\/workspace\/+/i, "")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
}
