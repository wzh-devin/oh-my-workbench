import { ProviderProbeService } from "./providers/probe.ts"
import { createAgentRuntime } from "./runtime/engine.ts"
import { executePiLoop } from "./runtime/loop/pi.ts"
import {
  bindGrpcServer,
  closeGrpcServer,
  createGrpcServer,
} from "./transport/grpc/server.ts"
import { prepareSocket } from "./transport/grpc/socket.ts"

process.umask(0o077)
const socket =
  process.env.AGENT_RUNTIME_SOCKET ??
  `/tmp/oh-my-workbench-${process.getuid?.()}/runtime.sock`
await prepareSocket(socket)

const probes = new ProviderProbeService()
const runtime = createAgentRuntime(executePiLoop)
const server = createGrpcServer(probes, runtime)
await bindGrpcServer(server, socket)
console.info("Agent Runtime 已启动")

let stopping = false
const stop = () => {
  if (stopping) return
  stopping = true
  runtime.dispose()
  void closeGrpcServer(server).catch(() => {
    process.exitCode = 1
  })
}
process.once("SIGINT", stop)
process.once("SIGTERM", stop)
