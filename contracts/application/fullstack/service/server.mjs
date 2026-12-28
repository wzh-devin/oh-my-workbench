import { readFileSync } from "node:fs"
import { createServer } from "node:http"

const dev = process.argv.includes("--dev")
const port = Number(process.env.PORT ?? 8080)
const page = readFileSync(new URL("../site/index.html", import.meta.url))

/** 同源提供首页、健康检查和无状态问候接口。 */
function serve(request, response) {
  const url = URL.parse(request.url, "http://localhost")
  if (!url) return response.writeHead(400).end()
  if (request.method !== "GET") {
    return response.writeHead(405, { Allow: "GET" }).end()
  }
  if (url.pathname === "/") {
    return response
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(page)
  }
  if (url.pathname === "/health") {
    return response.writeHead(200).end("ok")
  }
  if (url.pathname !== "/api/hello") {
    return response.writeHead(404).end()
  }

  const name = url.searchParams.get("name")?.trim()
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  if (!name || name.length > 32) {
    return response
      .writeHead(400)
      .end(JSON.stringify({ error: "请输入 1 到 32 个字符" }))
  }
  response.end(JSON.stringify({ message: "你好，" + name + "！" }))
}

createServer(serve).listen(port, dev ? "127.0.0.1" : "0.0.0.0")
