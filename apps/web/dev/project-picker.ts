import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import type { Plugin } from "vite"

const route = "/__workbench/choose-project"
const mac = process.platform === "darwin"
const program = mac ? "/usr/bin/osascript" : "/usr/bin/zenity"
const prompt = "选择包含 omw.json 的项目目录"
const args = mac
  ? [
      "-e",
      `try
        return POSIX path of (choose folder with prompt "${prompt}")
      on error number -128
        return ""
      end try`,
    ]
  : ["--file-selection", "--directory", "--title=" + prompt]

/** 只在本机开发服务器上通过系统选择器获取用户确认的绝对路径。 */
export function projectPicker(): Plugin | false {
  if (
    !existsSync(program) ||
    (!mac && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
  )
    return false
  let pending = false
  return {
    name: "workbench-project-picker",
    apply: "serve",
    /** 生产构建和没有桌面选择器的开发机保留手动输入。 */
    config() {
      return {
        define: { "import.meta.env.DEV_PROJECT_PICKER": JSON.stringify(route) },
      }
    },
    /** 请求不能指定命令、参数或待读取的路径，取消选择时不返回目录。 */
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== route) return next()
        const { remoteAddress, localPort } = req.socket
        const { host, origin } = req.headers
        // 即使 Vite 对局域网开放，也只接受本机页面的同源操作。
        if (
          req.method !== "POST" ||
          !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
            remoteAddress ?? ""
          ) ||
          ![
            `127.0.0.1:${localPort}`,
            `localhost:${localPort}`,
            `[::1]:${localPort}`,
          ].includes(host ?? "") ||
          origin !== "http://" + host
        ) {
          res.writeHead(403).end()
          return
        }
        if (pending) {
          res.writeHead(409).end()
          return
        }
        pending = true
        const picker = execFile(
          program,
          args,
          { timeout: 120000 },
          (error, stdout) => {
            pending = false
            if (res.destroyed) return
            if (error) {
              res.writeHead(!mac && error.code === 1 ? 204 : 500).end()
              return
            }
            const path = stdout.replace(/\n$/, "")
            if (!path) {
              res.writeHead(204).end()
              return
            }
            res
              .writeHead(200, {
                "Content-Type": "text/plain; charset=utf-8",
                "Cache-Control": "no-store",
              })
              .end(path)
          }
        )
        res.on("close", () => {
          if (!res.writableEnded) picker.kill()
        })
      })
    },
  }
}
