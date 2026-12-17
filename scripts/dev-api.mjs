// Start the local API and its private worker from either a development or prebuilt checkout.
import { execFileSync, spawn } from "node:child_process"
import { existsSync, readFileSync, mkdirSync, chmodSync } from "node:fs"
import { get } from "node:http"
import { resolve } from "node:path"
import { parseEnv } from "node:util"
import { prepareSystemApps } from "./system-apps.mjs"

const root = resolve(import.meta.dirname, "..")
const file = resolve(root, ".env.local")
const config = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {}
const env = { ...process.env }
const services = new Set()
let stopping = false

/** Stop the API and its private worker together, including when pnpm exits. */
function shutdown() {
  stopping = true
  for (const service of services) service.kill("SIGTERM")
}

/** Propagate an unexpected worker exit so pnpm never advertises a broken deployment path. */
function run(command, args, variables) {
  const child = spawn(command, args, {
    cwd: api,
    stdio: "inherit",
    env: variables,
  })
  services.add(child)
  child.on("error", (error) => {
    console.error(error)
    process.exitCode = 1
    shutdown()
  })
  child.on("exit", (code, signal) => {
    services.delete(child)
    if (!stopping) {
      if (signal !== "SIGINT" && signal !== "SIGTERM")
        process.exitCode = code || 1
      shutdown()
    }
  })
}

const systemApps = (env.DEV_SYSTEM_APPS ?? config.DEV_SYSTEM_APPS) === "true"
const home = env.OMW_HOME_HOST ?? config.OMW_HOME_HOST
const sandbox =
  (env.SANDBOX_ENABLED ?? config.SANDBOX_ENABLED ?? String(Boolean(home))) ===
  "true"
const api = resolve(root, "apps/api")
const bin = resolve(api, "bin")
const managed = systemApps || sandbox
const programs = managed ? ["server", "deployer"] : ["server"]
if (systemApps) programs.push("app-build")
if (process.argv.includes("--prebuilt")) {
  for (const name of programs) {
    if (!existsSync(resolve(bin, name)))
      throw new Error("请先运行 pnpm build 构建 " + name)
  }
} else {
  execFileSync(
    "go",
    ["build", "-o", "bin/", ...programs.map((name) => "./cmd/" + name)],
    {
      cwd: api,
      stdio: "inherit",
    }
  )
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
if (managed) {
  const state = resolve(root, ".secrets/dev")
  const socket = resolve(state, "deployer.sock")
  if (Buffer.byteLength(socket) > 103)
    throw new Error("项目路径过长，无法创建本地部署套接字")
  const worker = { PATH: env.PATH, HOME: env.HOME }
  const directory = resolve(state, "deployer")
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  chmodSync(state, 0o700)
  chmodSync(directory, 0o700)
  env.DEPLOYER_SOCKET = socket
  if (sandbox) {
    if (!home) throw new Error("启用沙箱需要配置 OMW_HOME_HOST")
    env.SANDBOX_ENABLED = "true"
    worker.OMW_HOME_HOST = home
    worker.SANDBOX_NETWORK =
      env.SANDBOX_NETWORK ?? config.SANDBOX_NETWORK ?? "sandbox-net"
    worker.SANDBOX_IMAGE =
      env.SANDBOX_IMAGE ?? config.SANDBOX_IMAGE ?? "omw-sandbox-daemon:latest"
    worker.SANDBOX_PUBLISH_LOOPBACK = "true"
    const networks = execFileSync(
      "docker",
      ["network", "ls", "--format", "{{.Name}}"],
      { encoding: "utf8" }
    )
      .trim()
      .split("\n")
    if (!networks.includes(worker.SANDBOX_NETWORK))
      execFileSync("docker", ["network", "create", worker.SANDBOX_NETWORK], {
        stdio: "inherit",
      })
  }
  if (systemApps) {
    const repositories = prepareSystemApps(state)
    // The host API and its worker share a private Unix socket outside the container namespace.
    env.SYSTEM_APP_ROOT = resolve(state, "bundles")
    worker.RELEASE_ROOT = resolve(
      root,
      "apps/api",
      env.SUB_APP_ROOT ?? config.SUB_APP_ROOT ?? "data/sub-apps",
      "releases"
    )
    env.SUB_APP_ENVOY_BIND = "10.254.184.2"
    env.SUB_APP_IMAGE_REPOSITORIES = [
      ...new Set([
        ...repositories,
        ...(
          env.SUB_APP_IMAGE_REPOSITORIES ??
          config.SUB_APP_IMAGE_REPOSITORIES ??
          ""
        )
          .split(",")
          .filter(Boolean),
      ]),
    ].join(",")
    env.SUB_APP_DOMAIN ??= config.SUB_APP_DOMAIN || "apps.localhost:19091"
    env.WORKBENCH_ORIGIN ??= config.WORKBENCH_ORIGIN || "http://localhost:3000"
    env.COOKIE_SECURE ??= config.COOKIE_SECURE || "false"
  }
  run(resolve(bin, "deployer"), ["-root", directory, "-listen", socket], worker)
  // Finish binding the local control socket before startup recovery scans for leases.
  for (let i = 0; i < 100; i++) {
    const result = await new Promise((resolveHealth) => {
      const request = get(
        { socketPath: socket, path: "/healthz", timeout: 500 },
        (res) => {
          res.resume()
          resolveHealth(res.statusCode === 204)
        }
      )
      request.on("timeout", () => request.destroy())
      request.on("error", () => resolveHealth(false))
    })
    if (result) break
    if (stopping || i === 99) {
      shutdown()
      throw new Error("部署执行器未就绪")
    }
    await new Promise((done) => setTimeout(done, 100))
  }
}
if (!stopping) run(resolve(bin, "server"), [], env)
