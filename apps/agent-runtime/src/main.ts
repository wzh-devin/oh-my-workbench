import { lstat, mkdir } from "node:fs/promises"
import path from "node:path"
import { ModelService } from "./models/service.ts"
import { bindServer, closeServer, createServer } from "./rpc/server.ts"

process.umask(0o077)
const socket =
  process.env.AGENT_RUNTIME_SOCKET ??
  `/tmp/oh-my-workbench-${process.getuid?.()}/runtime.sock`
if (!path.isAbsolute(socket))
  throw new Error("AGENT_RUNTIME_SOCKET 必须为绝对路径")
const directory = path.dirname(socket)
await mkdir(directory, { recursive: true, mode: 0o700 })
const info = await lstat(directory)
if (
  !info.isDirectory() ||
  info.uid !== process.getuid?.() ||
  (info.mode & 0o077) !== 0
) {
  throw new Error("Runtime socket 目录必须属于当前用户且仅当前用户可访问")
}
try {
  await lstat(socket)
  throw new Error("Runtime socket 已存在，请确认旧进程已退出后清理")
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
    throw error
}

const server = createServer(new ModelService())
await bindServer(server, socket)
console.info("Agent Runtime 已启动")

let stopping = false
const stop = () => {
  if (stopping) return
  stopping = true
  void closeServer(server).catch(() => {
    process.exitCode = 1
  })
}
process.once("SIGINT", stop)
process.once("SIGTERM", stop)
