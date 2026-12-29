import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname } from "node:path"
import * as api from "./api.mjs"
import { dispatchAction } from "./identity.mjs"

const types = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript"],
  [".css", "text/css"], [".svg", "image/svg+xml"], [".png", "image/png"],
  [".jpg", "image/jpeg"], [".webp", "image/webp"], [".woff2", "font/woff2"],
])

/** Keep private actions separate from browser APIs and public assets. */
async function route(req) {
  const url = new URL(req.url, "http://app.local")
  if (url.pathname === "/ready") {
    try {
      await api.ready?.()
      return new Response("ok")
    } catch {
      // Never switch traffic to an instance whose required services are unavailable.
      return new Response(null, { status: 503 })
    }
  }
  const isAction = url.pathname.startsWith("/__actions/")
  if (isAction || url.pathname.startsWith("/api/")) {
    const init = { method: req.method, headers: req.headers }
    if (!["GET", "HEAD"].includes(req.method)) {
      if (req.headers["sec-fetch-site"] === "cross-site" ||
          req.headers["content-type"]?.split(";")[0] !== "application/json")
        return new Response(null, { status: 403 })
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 1048576) return new Response(null, { status: 413 })
        chunks.push(chunk)
      }
      init.body = Buffer.concat(chunks)
    }
    const request = new Request(url, init)
    return isAction ? dispatchAction(request, api.action) : api.default(request)
  }
  if (!["GET", "HEAD"].includes(req.method)) return new Response(null, { status: 405 })
  const file = url.pathname === "/" ? "/index.html" : url.pathname
  const type = types.get(extname(file))
  if (!type || !/^\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(file))
    return new Response(null, { status: 404 })
  const data = await readFile(new URL("../public" + file, import.meta.url))
  return new Response(data, { headers: { "Content-Type": type } })
}

/** Keep internal errors and configuration out of responses. */
createServer(async (req, res) => {
  try {
    const response = await route(req)
    const body = await response.arrayBuffer()
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(body))
  } catch (error) {
    const status = [400, 403, 404, 409, 413, 503].includes(error.status) ? error.status :
      error.code === "ENOENT" ? 404 : 500
    res.writeHead(status)
    res.end()
  }
}).listen(Number(process.env.PORT || 8080), "0.0.0.0")
