import { ServerCredentials } from "@grpc/grpc-js"
import { handlers } from "./grpc/handler.ts"
import { createGrpcServer } from "./grpc/server.ts"

const server = createGrpcServer(handlers)
const address = process.env.AGENT_RUNTIME_ADDR ?? "127.0.0.1:11991"

server.bindAsync(address, ServerCredentials.createInsecure(), (error) => {
  if (error) {
    server.forceShutdown()
    throw error
  }

  console.log(`Agent Runtime gRpc: ${address}`)
})

for (const signal of ["SIGINT", "STGTERM"] as const) {
  process.once(signal, () => {
    server.tryShutdown((error) => {
      if (error) {
        server.forceShutdown()
        process.exitCode = 1
      }
    })
  })
}
