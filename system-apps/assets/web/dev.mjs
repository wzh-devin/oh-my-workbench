// 本地开发入口。签名私钥只存在于启动进程，正式镜像不运行此文件。
import { execFileSync, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer as tcp_server } from "node:net"
import { resolve } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { parseEnv } from "node:util"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { createServer } from "vite"

const root = resolve(import.meta.dirname, "..")
const state = resolve(root, ".secrets/standalone")
const file = resolve(state, ".env")
const host = "127.0.0.1"
const port = 5287
const origin = `http://${host}:${port}`
const localHosts = new Set([`${host}:${port}`, `localhost:${port}`])
const api = "http://127.0.0.1:15287"
const session = randomBytes(32).toString("hex")
const { privateKey, publicKey } = await generateKeyPair("EdDSA", {
  crv: "Ed25519",
})
const header = { alg: "EdDSA", kid: "local" }

/** 仅签发短期本地浏览器身份，沿用 Go API 的签名、部署和用户校验。 */
function browserToken() {
  return new SignJWT({
    via: "browser",
    dep: "local",
    sid: session,
    workbench: origin,
  })
    .setProtectedHeader(header)
    .setIssuer("omw-gateway")
    .setAudience("assets-local")
    .setSubject("1")
    .setExpirationTime("60s")
    .sign(privateKey)
}

/** 允许两种本机访问地址，浏览器提供的来源必须与当前页面地址一致。 */
async function authorize(req, res) {
  const { origin: from, host: authority } = req.headers
  if (
    !localHosts.has(authority) ||
    (from !== undefined && from !== `http://${authority}`) ||
    (req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin")
  ) {
    return false
  }
  const path = new URL(req.url, origin).pathname
  if (
    /^\/api\/assets\/(challenge|unlock|(entries|connections)\/\d+\/lock)\/?$/.test(
      path
    )
  ) {
    res.writeHead(403, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ message: "加锁和解锁需要通过工作台运行资产应用" }))
    return req.url
  }
  req.headers["x-omw-identity"] = await browserToken()
}

/** 通过已有接口初始化空库，后续启动保留用户修改过的配置。 */
async function initializeStorage(secret) {
  const headers = {
    "X-Omw-Identity": await browserToken(),
    "Content-Type": "application/json",
  }
  const url = api + "/api/assets/connections"
  const list = await fetch(url, { headers })
  if (!list.ok) throw new Error(`无法读取存储连接 (HTTP ${list.status})`)
  if ((await list.json()).data.length) return
  const saved = await fetch(url + "/save", {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "本地 MinIO",
      endpoint: "http://127.0.0.1:15987",
      bucket: "assets-dev",
      region: "us-east-1",
      prefix: "workbench",
      addressingStyle: "path",
      accessKey: "assets-dev",
      secretKey: secret,
      enabled: true,
    }),
  })
  if (!saved.ok) throw new Error(`创建本地连接失败 (HTTP ${saved.status})`)
  const { data } = await saved.json()
  const checked = await fetch(`${url}/${data.id}/test`, {
    method: "POST",
    headers,
  })
  if (!checked.ok) throw new Error((await checked.json()).message)
}

// 在操作共享的数据卷和容器之前检查端口，重复启动不能停掉已有实例。
for (const candidate of [port, Number(new URL(api).port)]) {
  const probe = tcp_server()
  try {
    probe.listen(candidate, host)
    await once(probe, "listening")
  } catch (error) {
    if (error.code !== "EADDRINUSE") throw error
    console.error(
      `端口 ${candidate} 已占用。若资产已在运行，请直接访问 ${origin}/`
    )
    process.exit(1)
  }
  probe.close()
}

mkdirSync(state, { recursive: true, mode: 0o700 })
// 密钥和数据卷一起复用，重启时不能重新生成，否则旧凭证无法解密。
if (!existsSync(file)) {
  writeFileSync(
    file,
    [
      `LOCAL_DB_PASSWORD=${randomBytes(24).toString("hex")}`,
      `LOCAL_S3_PASSWORD=${randomBytes(24).toString("hex")}`,
      `LOCAL_ASSETS_KEY=${randomBytes(32).toString("base64")}`,
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 }
  )
}
const config = parseEnv(readFileSync(file, "utf8"))
const compose = ["compose", "-f", "compose.dev.yaml"]
const options = {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, ...config },
}
const bin = resolve(state, "assets")
execFileSync("go", ["build", "-o", bin, "."], {
  cwd: resolve(root, "api"),
  stdio: "inherit",
})
execFileSync("docker", [...compose, "up", "-d", "--wait"], options)
execFileSync(
  "docker",
  [
    ...compose,
    "exec",
    "-T",
    "storage",
    "mc",
    "mb",
    "--ignore-existing",
    "local/assets-dev",
  ],
  options
)

const backend = spawn(bin, [], {
  cwd: root,
  stdio: "inherit",
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TZ: "Asia/Shanghai",
    ASSETS_LISTEN_HOST: host,
    PORT: new URL(api).port,
    DATABASE_URL: `postgres://assets:${config.LOCAL_DB_PASSWORD}@127.0.0.1:15487/assets?sslmode=disable`,
    ASSETS_ENCRYPTION_KEY: config.LOCAL_ASSETS_KEY,
    OMW_APP_ID: "assets-local",
    OMW_DEPLOYMENT_ID: "local",
    OMW_IDENTITY_JWKS: JSON.stringify({
      keys: [{ ...(await exportJWK(publicKey)), ...header }],
    }),
  },
})
const exit = once(backend, "exit")
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => backend.kill("SIGTERM"))
}
let web
try {
  // 迁移在监听前执行，仅重试尚未开始监听的情形。
  for (let attempt = 0; ; attempt++) {
    if (backend.exitCode !== null || backend.signalCode)
      throw new Error("资产 API 已退出")
    try {
      const ready = await fetch(api + "/ready", {
        signal: AbortSignal.timeout(3000),
      })
      if (!ready.ok) throw new Error(`资产 API 未就绪 (HTTP ${ready.status})`)
      break
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED" || attempt >= 150) throw error
      await delay(200)
    }
  }
  await initializeStorage(config.LOCAL_S3_PASSWORD)
  web = await createServer({
    root: import.meta.dirname,
    server: {
      host,
      port,
      strictPort: true,
      cors: false,
      proxy: { "/api/": { target: api, bypass: authorize } },
    },
  })
  await web.listen()
  console.log(`资产已启动  ${origin}/?view=connections  按 Ctrl+C 停止`)
  const [code] = await exit
  if (code) process.exitCode = code
} finally {
  backend.kill("SIGTERM")
  await web?.close()
  await exit
  execFileSync("docker", [...compose, "stop"], options)
}
