import { getJson, HttpError } from "./http.ts"
import { array, object } from "./protocol-utils.ts"
import type { CatalogModel } from "./types.ts"

type CatalogShape = {
  field: string
  id: string
  name?: string
  protocol: string
  include?(entry: Record<string, unknown>): boolean
  extractConfig?(
    entry: Record<string, unknown>
  ): Record<string, unknown> | undefined
  pagination?: "anthropic" | "gemini"
}

/** 目录只产生候选配置；分页有总量上限，不从第三方模型注册表补充能力。 */
export async function readCatalog(
  url: URL,
  headers: Headers,
  shape: CatalogShape,
  signal: AbortSignal
): Promise<CatalogModel[]> {
  const models = new Map<string, CatalogModel>()
  const cursors = new Set<string>()
  let size = 0
  for (let page = 0; page < 20; page++) {
    const body = object(await getJson(url, headers, signal))
    const entries = array(body[shape.field])
    for (const value of entries) {
      const entry = object(value)
      if (shape.include && !shape.include(entry)) continue
      const modelId = entry[shape.id]
      if (
        typeof modelId !== "string" ||
        !modelId ||
        modelId.length > 255 ||
        /[\s\p{Cc}]/u.test(modelId)
      ) {
        throw new HttpError("INVALID_RESPONSE")
      }
      if (
        shape.protocol === "gemini" &&
        Array.isArray(entry.supportedGenerationMethods) &&
        !entry.supportedGenerationMethods.includes("generateContent")
      ) {
        continue
      }
      const display = shape.name ? entry[shape.name] : undefined
      const name = (
        typeof display === "string" && display.trim() ? display.trim() : modelId
      )
        .replace(/[\p{Cc}]/gu, "")
        .slice(0, 100)
      if (models.has(modelId)) continue
      const extracted = shape.extractConfig?.(entry)
      const configJson = Buffer.from(
        JSON.stringify({
          protocol: shape.protocol,
          source: { type: "provider" },
          ...(extracted ?? {}),
        })
      )
      size += Buffer.byteLength(modelId + name) + configJson.length + 64
      if (models.size >= 2000 || size > 700_000) {
        throw new HttpError("RESPONSE_TOO_LARGE")
      }
      models.set(modelId, { modelId, name, configJson })
    }
    let cursor: unknown
    if (shape.pagination === "anthropic") {
      if (body.has_more === true) {
        if (typeof body.last_id !== "string" || !body.last_id) {
          throw new HttpError("INVALID_RESPONSE")
        }
        cursor = body.last_id
      } else if (body.has_more !== false && body.has_more !== undefined) {
        throw new HttpError("INVALID_RESPONSE")
      }
    } else if (shape.pagination === "gemini") {
      cursor = body.nextPageToken
    }
    if (cursor === undefined || cursor === "") {
      return [...models.values()].sort((a, b) =>
        a.modelId.localeCompare(b.modelId)
      )
    }
    if (typeof cursor !== "string" || !cursor || cursors.has(cursor)) {
      throw new HttpError("INVALID_RESPONSE")
    }
    cursors.add(cursor)
    url.searchParams.set(
      shape.pagination === "anthropic" ? "after_id" : "pageToken",
      cursor
    )
  }
  throw new HttpError("RESPONSE_TOO_LARGE")
}
