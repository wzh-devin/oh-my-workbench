import { prepareSocket } from "./rpc/socket.ts"
import { ModelService } from "./models/service.ts"
import { bindServer, closeServer, createServer } from "./rpc/server.ts"

process.umask(0o077)
const socket =
  process.env.AGENT_RUNTIME_SOCKET ??
  `/tmp/oh-my-workbench-${process.getuid?.()}/runtime.sock`
await prepareSocket(socket)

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
