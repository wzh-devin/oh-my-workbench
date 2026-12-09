import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const api = path.join(root, "apps/api")
const runtime = path.join(root, "apps/agent-runtime")
const bin = path.join(api, ".bin")
const goOutput = path.join(api, "internal/platform/agentruntime/gen")
const tsOutput = path.join(runtime, "src/transport/grpc/gen")
const proto = "contracts/agent-runtime/v1/runtime.proto"

/** 运行生成工具；失败时保留其退出码，避免提交不完整的生成物。 */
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
    "--outDir=src/transport/grpc/gen",
    "../../" + proto,
  ],
  runtime
)

// 统一生成器留下的尾空白，保证重新生成后仍能通过 Git 空白检查。
for (const filename of readdirSync(tsOutput, { recursive: true })) {
  if (!filename.endsWith(".ts")) continue
  const target = path.join(tsOutput, filename)
  const source = readFileSync(target, "utf8")
  writeFileSync(target, source.replace(/[\t ]+$/gm, "").trimEnd() + "\n")
}
