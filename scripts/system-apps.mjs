// Start the shared local gateway without reading or building application sources.
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")

/** Prepare networking and repository permissions without changing any application release. */
export function prepareSystemApps(state, appIds, imageRepositories = "") {
  const directory = resolve(state, "bundles")
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  // The local builder uses this repository prefix for new installations.
  const ids = [
    ...new Set(
      appIds
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
    ),
  ]
  if (
    ids.some(
      (id) => !/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(id) || id.includes("--")
    )
  )
    throw new Error("DEV_SYSTEM_APP_IDS 包含无效的应用标识")
  const repositories = [
    "omw.local/workspace/apps",
    ...ids.map((id) => "omw.local/system/" + id),
    ...imageRepositories
      .split(",")
      .map((repo) => repo.trim())
      .filter(Boolean),
  ]
  const policyPath = resolve(state, "deployer/policy.json")
  const policy = existsSync(policyPath)
    ? JSON.parse(readFileSync(policyPath, "utf8"))
    : {}
  // A running release may still need its approved repository during recovery or rollback.
  const approved = [
    ...new Set([...repositories, ...(policy.repositories ?? [])]),
  ]
  const project = "omw-dev"
  const compose = [
    "compose",
    "-p",
    project,
    "-f",
    resolve(root, "deploy/local/dev.yaml"),
  ]
  mkdirSync(resolve(state, "traefik"), { recursive: true, mode: 0o700 })
  const ports = new Set(["5432", "443", "993"])
  for (const rule of Object.values(policy.apps ?? {})) {
    for (const address of Object.values(rule.targets ?? {})) {
      ports.add(address.split(":").at(-1))
    }
  }
  // The old dev proxy owns both the published port and the fixed bridge IP.
  // Leave storage and any other services in this Compose project untouched.
  const legacy = execFileSync(
    "docker",
    [
      "ps",
      "--quiet",
      "--filter",
      "label=com.docker.compose.project=" + project,
      "--filter",
      "label=com.docker.compose.service=envoy",
    ],
    { encoding: "utf8" }
  ).trim()
  if (legacy) {
    execFileSync(
      "docker",
      [...compose, "pull", "--policy", "missing", "traefik"],
      { stdio: "inherit" }
    )
    execFileSync("docker", ["stop", ...legacy.split("\n")], {
      stdio: "inherit",
    })
  }
  execFileSync("docker", [...compose, "up", "-d", "--no-deps", "traefik"], {
    stdio: "inherit",
    env: {
      ...process.env,
      SUB_APP_TCP_PORTS: [...ports].join(" "),
      COMPOSE_REMOVE_ORPHANS: "0",
    },
  })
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
      gateway: project + "-traefik-1",
      apps: policy.apps ?? {},
    }),
    { mode: 0o600 }
  )
  return approved
}
