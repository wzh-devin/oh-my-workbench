// Prepare public release metadata and the shared local gateway. Application configuration belongs to the deployment wizard.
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

/** Pin a local release and keep its installation ID stable without packaging credentials or grants. */
function bundle(id, cwd) {
  const dir = resolve(root, "../oh-my-workbench-" + id)
  if (id !== "todos" || existsSync(resolve(dir, "omw.json"))) {
    const pin = execFileSync(
      resolve(root, "apps/api/bin/app-build"),
      ["-out", cwd, "-id", id, dir],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      }
    ).trim()
    return pin.split("@")[0]
  }

  // Prebuilt v1 projects still provide their own catalog and package.
  const source = resolve(dir, "dist", id + ".zip")
  if (!existsSync(source)) {
    execFileSync("bash", ["build.sh"], {
      cwd: dir,
      stdio: "inherit",
      env: {
        ...process.env,
        IMAGE: "omw.local/system/" + id + ":dev",
        VERSION: "dev",
        PACKAGE_URL: "https://catalog.localhost/" + id + ".zip",
      },
    })
  }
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
  writeFileSync(resolve(cwd, "manifest.json"), JSON.stringify(manifest))
  // ZIP timestamps must not change the package digest when retrying an interrupted first boot.
  utimesSync(resolve(cwd, "manifest.json"), 946684800, 946684800)
  // Replace only the manifest in a copy so the pinned bundle retains every static asset.
  const pkg = resolve(cwd, id + ".zip")
  execFileSync("zip", ["-q", "-X", source, "manifest.json", "--out", pkg], {
    cwd,
    env: { ...process.env, TZ: "UTC" },
  })
  const metadata = resolve(cwd, id + ".json")
  const installation = existsSync(metadata)
    ? JSON.parse(readFileSync(metadata, "utf8")).installation
    : ((randomBytes(8).readBigUInt64BE() >> 2n) + 1n).toString()
  if (typeof installation !== "string" || !/^[1-9]\d*$/.test(installation))
    throw new Error("无效的系统应用安装编号 " + id)
  writeFileSync(
    metadata,
    JSON.stringify({
      installation,
      version: release.version,
      sha256: createHash("sha256").update(readFileSync(pkg)).digest("hex"),
    })
  )
  return repo
}

/** Start only the gateway and retain operator-provided destination grants across restarts. */
export function prepareSystemApps(state) {
  const directory = resolve(state, "bundles")
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const repositories = ["todos", "notes"].map((id) => bundle(id, directory))
  const policyPath = resolve(state, "deployer/policy.json")
  const policy = existsSync(policyPath)
    ? JSON.parse(readFileSync(policyPath, "utf8"))
    : {}
  // A running release may still need its approved repository during recovery or rollback.
  const approved = [
    ...new Set([...repositories, ...(policy.repositories ?? [])]),
  ]
  const project = "omw-dev"
  execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      resolve(root, "deploy/local/dev.yaml"),
      "up",
      "-d",
      "--no-deps",
      "envoy",
    ],
    {
      stdio: "inherit",
      env: { ...process.env, COMPOSE_REMOVE_ORPHANS: "0" },
    }
  )
  const ingress = execFileSync(
    "docker",
    ["network", "inspect", "--format", "{{.Id}}", project + "_ingress"],
    { encoding: "utf8" }
  ).trim()
  writeFileSync(
    policyPath,
    JSON.stringify({
      ingress,
      repositories: approved,
      gateway: project + "-envoy-1",
      apps: policy.apps ?? {},
    }),
    { mode: 0o600 }
  )
  return approved
}
