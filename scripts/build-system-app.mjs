// Prepare one local system package on explicit request. Registration and deployment stay separate.
import { execFileSync } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")

const [id, sourcePath] = process.argv.slice(2)
if (
  process.argv.length !== 4 ||
  !sourcePath.trim() ||
  !/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(id) ||
  id.includes("--")
)
  throw new Error("用法：pnpm app:build:local <应用标识> <源码目录>")

const dir = resolve(sourcePath)
const bundles = resolve(root, ".secrets/dev/bundles")
mkdirSync(bundles, { recursive: true, mode: 0o700 })
if (existsSync(resolve(dir, "omw.json"))) {
  // Keep an existing installation on its approved repository, even before the next API restart.
  const policy = resolve(root, ".secrets/dev/deployer/policy.json")
  const approved = existsSync(policy)
    ? (JSON.parse(readFileSync(policy, "utf8")).repositories ?? [])
    : []
  const previous = resolve(bundles, id + ".zip")
  let registry = "omw.local/system"
  if (existsSync(previous)) {
    const manifest = JSON.parse(
      execFileSync("unzip", ["-p", previous, "manifest.json"], {
        encoding: "utf8",
      })
    )
    const repository = manifest.components.api?.image.split("@")[0]
    if (repository?.endsWith("/" + id) && approved.includes(repository))
      registry = repository.slice(0, -(id.length + 1))
  }
  execFileSync(
    "pnpm",
    ["app:build", "-out", bundles, "-registry", registry, "-id", id, dir],
    { cwd: root, stdio: "inherit" }
  )
} else {
  // Only import prebuilt legacy packages. A missing project descriptor never authorizes a host script.
  const source = resolve(dir, "dist", id + ".zip")
  if (!existsSync(source))
    throw new Error("找不到 omw.json 或预构建的 " + source)
  const catalog = JSON.parse(
    readFileSync(resolve(dir, "dist/catalog.json"), "utf8")
  )
  const release = catalog.items.find((item) => item.id === id)
  if (
    createHash("sha256").update(readFileSync(source)).digest("hex") !==
    release?.sha256
  )
    throw new Error("系统应用目录与发布包不匹配 " + id)
  const manifest = JSON.parse(
    execFileSync("unzip", ["-p", source, "manifest.json"], { encoding: "utf8" })
  )
  const image = manifest.components.api.image
  const repo = image.split("@")[0].replace(/:[^/]+$/, "")
  const digests = JSON.parse(
    execFileSync(
      "docker",
      ["image", "inspect", "--format", "{{json .RepoDigests}}", image],
      { encoding: "utf8" }
    )
  )
  const pin = digests?.find((digest) => digest.startsWith(repo + "@sha256:"))
  if (!pin) throw new Error("缺少本机固定镜像摘要 " + image)
  manifest.components.api.image = pin
  writeFileSync(resolve(bundles, "manifest.json"), JSON.stringify(manifest))
  // Keep repeated imports of the same legacy bundle byte-identical.
  utimesSync(resolve(bundles, "manifest.json"), 946684800, 946684800)
  // Replace only the manifest in a copy so the pinned bundle retains every static asset.
  const pkg = resolve(bundles, id + ".zip")
  execFileSync("zip", ["-q", "-X", source, "manifest.json", "--out", pkg], {
    cwd: bundles,
    env: { ...process.env, TZ: "UTC" },
  })
  const metadata = resolve(bundles, id + ".json")
  const installation = existsSync(metadata)
    ? JSON.parse(readFileSync(metadata, "utf8")).installation
    : ((randomBytes(8).readBigUInt64BE() >> 2n) + 1n).toString()
  if (typeof installation !== "string" || !/^[1-9]\d*$/.test(installation))
    throw new Error("无效的系统应用制品编号 " + id)
  writeFileSync(
    metadata,
    JSON.stringify({
      installation,
      version: release.version,
      sha256: createHash("sha256").update(readFileSync(pkg)).digest("hex"),
    })
  )
}
console.log(
  `${id} 系统包已准备好。升级时在「可部署版本」点击「导入系统包」或「检查并登记」，再选择「配置并发布」。`
)
