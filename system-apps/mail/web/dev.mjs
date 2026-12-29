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
const port = 5257
const origin = `http://${host}:${port}`
const localHosts = new Set([`${host}:${port}`, `localhost:${port}`])
const api = "http://127.0.0.1:15257"
const session = randomBytes(32).toString("hex")
const { privateKey, publicKey } = await generateKeyPair("EdDSA", {
  crv: "Ed25519",
})
const header = { alg: "EdDSA", kid: "local" }

/** 只为本机同源请求签发短期浏览器身份，覆盖客户端传入的身份头。 */
async function authorize(req) {
  const { origin: from, host: authority, "sec-fetch-site": site } = req.headers
  if (
    !localHosts.has(authority) ||
    (from !== undefined && from !== `http://${authority}`) ||
    (site !== undefined && site !== "same-origin")
  ) {
    return false
  }
  req.headers["x-omw-identity"] = await new SignJWT({
    via: "browser",
    dep: "local",
    sid: session,
    workbench: `http://${authority}`,
  })
    .setProtectedHeader(header)
    .setIssuer("omw-gateway")
    .setAudience("mail-local")
    .setSubject("1")
    .setExpirationTime("60s")
    .sign(privateKey)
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
      `端口 ${candidate} 已占用。若邮箱已在运行，请直接访问 ${origin}/`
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
      `LOCAL_MAIL_KEY=${randomBytes(32).toString("base64")}`,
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
  env: { ...process.env, LOCAL_DB_PASSWORD: config.LOCAL_DB_PASSWORD },
}
const bin = resolve(state, "mail")
execFileSync("go", ["build", "-o", bin, "."], {
  cwd: resolve(root, "api"),
  stdio: "inherit",
})
execFileSync("docker", [...compose, "up", "-d", "--wait"], options)
const backend = spawn(bin, [], {
  cwd: root,
  stdio: "inherit",
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TZ: "Asia/Shanghai",
    MAIL_LISTEN_HOST: host,
    PORT: new URL(api).port,
    DATABASE_URL: `postgres://mail:${config.LOCAL_DB_PASSWORD}@127.0.0.1:15457/mail?sslmode=disable`,
    MAIL_ENCRYPTION_KEY: config.LOCAL_MAIL_KEY,
    OMW_APP_ID: "mail-local",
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
      throw new Error("邮箱 API 已退出")
    try {
      const ready = await fetch(api + "/ready", {
        signal: AbortSignal.timeout(3000),
      })
      if (!ready.ok) throw new Error(`邮箱 API 未就绪 (HTTP ${ready.status})`)
      break
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED" || attempt >= 150) throw error
      await delay(200)
    }
  }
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
  console.log(`邮箱已启动  ${origin}/  按 Ctrl+C 停止`)
  const [code] = await exit
  if (code) process.exitCode = code
} finally {
  backend.kill("SIGTERM")
  await web?.close()
  await exit
  execFileSync("docker", [...compose, "stop"], options)
}
