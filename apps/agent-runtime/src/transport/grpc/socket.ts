import { lstatSync, unlinkSync } from "node:fs"
import { lstat, mkdir } from "node:fs/promises"
import { createConnection } from "node:net"
import path from "node:path"

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}

async function isStale(socket: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const connection = createConnection(socket)
    const finish = (stale: boolean) => {
      connection.destroy()
      resolve(stale)
    }
    connection.once("connect", () => finish(false))
    connection.setTimeout(500, () => {
      connection.destroy()
      reject(
        new Error("Runtime socket 探测超时，未清理；请检查已有 Runtime 进程")
      )
    })
    connection.once("error", (error: NodeJS.ErrnoException) => {
      connection.destroy()
      if (error.code === "ECONNREFUSED" || error.code === "ENOENT") {
        resolve(true)
      } else {
        reject(new Error("无法确认 Runtime socket 状态，未清理"))
      }
    })
  })
}

/** 保留存活实例；仅回收当前用户拥有且明确拒绝连接的遗留 Unix socket。 */
export async function prepareSocket(socket: string): Promise<void> {
  if (!path.isAbsolute(socket)) {
    throw new Error("AGENT_RUNTIME_SOCKET 必须为绝对路径")
  }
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
  let previous
  try {
    previous = await lstat(socket)
  } catch (error) {
    if (missing(error)) return
    throw error
  }
  if (!previous.isSocket() || previous.uid !== process.getuid?.()) {
    throw new Error("Runtime socket 路径被其他文件占用，未清理")
  }
  if (!(await isStale(socket))) {
    throw new Error("Agent Runtime 已在运行，请停止已有实例后重新启动")
  }
  // 检查与删除之间不让出事件循环；并发启动的绑定仍由操作系统仲裁。
  try {
    const current = lstatSync(socket)
    if (
      !current.isSocket() ||
      current.uid !== previous.uid ||
      current.dev !== previous.dev ||
      current.ino !== previous.ino
    ) {
      throw new Error("Runtime socket 在启动期间发生变化，未清理；请重试")
    }
    unlinkSync(socket)
  } catch (error) {
    if (!missing(error)) throw error
  }
}
