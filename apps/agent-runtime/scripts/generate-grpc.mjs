import { mkdirSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const api = path.join(root, "apps/api")
const runtime = path.join(root, "apps/agent-runtime")
const bin = path.join(api, ".bin")
const goOutput = path.join(api, "internal/platform/agentruntime/gen")
const proto = "contracts/agent-runtime/v1/runtime.proto"

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

mkdirSync(bin, { recursive: true })
mkdirSync(goOutput, { recursive: true })
for (const [name, module] of [
  ["protoc-gen-go", "google.golang.org/protobuf/cmd/protoc-gen-go"],
  ["protoc-gen-go-grpc", "google.golang.org/grpc/cmd/protoc-gen-go-grpc"],
]) {
  run("go", ["build", "-o", path.join(bin, name), module], api)
}
run(
  "protoc",
  [
    `--plugin=protoc-gen-go=${path.join(bin, "protoc-gen-go")}`,
    `--plugin=protoc-gen-go-grpc=${path.join(bin, "protoc-gen-go-grpc")}`,
    `--go_out=${goOutput}`,
    "--go_opt=paths=source_relative",
    `--go-grpc_out=${goOutput}`,
    "--go-grpc_opt=paths=source_relative",
    "-I",
    "contracts/agent-runtime/v1",
    proto,
  ],
  root
)
run(
  "pnpm",
  [
    "exec",
    "proto-loader-gen-types",
    "--longs=String",
    "--enums=String",
    "--defaults",
    "--oneofs",
    "--grpcLib=@grpc/grpc-js",
    "--importFileExtension=.ts",
    "--outDir=src/rpc/gen",
    "../../" + proto,
  ],
  runtime
)
