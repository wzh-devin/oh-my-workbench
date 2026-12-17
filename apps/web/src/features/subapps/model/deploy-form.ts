import type { ConfigInput, DeployDraft } from "./types"

export const DATABASE_URL = "DATABASE_URL"

/** 授权区只展示完整的 DNS 名称或单播 IPv4 和有效的 TCP 端口。节点独立核对实际地址。 */
export function validTarget(target: string) {
  const match = /^([a-z0-9.-]+):([1-9][0-9]{0,4})$/.exec(target)
  if (!match || Number(match[2]) > 65535) return false
  const host = match[1]
  if (
    host.length > 253 ||
    ["omw.internal", "database.omw.internal"].includes(host)
  )
    return false
  const parts = host.split(".")
  if (/^[0-9.]+$/.test(host)) {
    if (
      parts.length !== 4 ||
      parts.some(
        (part) => !/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255
      )
    )
      return false
    const [first, second] = parts.map(Number)
    return (
      first > 0 &&
      first !== 127 &&
      first < 224 &&
      !(first === 169 && second === 254) &&
      !(first === 10 && second === 231)
    )
  }
  return (
    parts.length > 1 &&
    parts.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  )
}

/** 只返回可展示的目标。空字符串表示 PostgreSQL 地址有误，其他格式由部署者手动授权。 */
export function databaseTarget(value: string) {
  if (!/^postgres(?:ql)?:/i.test(value)) return undefined
  const url = URL.parse(value)
  if (
    !url ||
    !url.hostname ||
    url.hash ||
    !/^postgres(?:ql)?:\/\/[^/?#]+(?<!:)(?:[/?#]|$)/i.test(value) ||
    Array.from(url.searchParams.keys()).some((key) =>
      ["host", "hostaddr", "port", "service", "servicefile"].includes(
        key.toLowerCase()
      )
    )
  )
    return ""
  const target = url.hostname.toLowerCase() + ":" + (url.port || "5432")
  return validTarget(target) ? target : ""
}

/** 只从当前清单生成表单，新增版本的网络和操作授权由用户明确勾选。 */
export function initialForm({
  release,
  base,
  defaults,
  availableUses,
}: DeployDraft): ConfigInput {
  const current = base?.releaseId === release.id ? base : null
  const previous = new Map(base?.env.map((item) => [item.key, item]))
  return {
    env: (release.manifest.env ?? []).map(({ key, stage, secret }) => {
      const saved = previous.get(key)
      return {
        key,
        value:
          !secret && !saved?.secret && stage === saved?.stage
            ? saved.value
            : "",
        keep: Boolean(current && secret && saved?.secret && saved.hasValue),
      }
    }),
    egress: current?.egress ?? [],
    resources: current?.resources ?? defaults,
    // 同名重装或操作契约变更后，必须重新授权。
    uses: availableUses.filter((offer) =>
      current?.uses?.some(
        (saved) =>
          saved.installationId === offer.installationId &&
          saved.mode === offer.mode &&
          saved.contract === offer.contract
      )
    ),
    actions:
      current?.actions ??
      (release.manifest.actions ?? []).map(({ mode, effect }) => ({
        mode,
        effect,
        enabled: false,
      })),
  }
}

/** 仅解析清单声明的单行变量，不展开 $ 引用或在错误中回显配置值。 */
export function readEnv(text: string, declared: ConfigInput["env"]) {
  const allowed = new Set(declared.map((item) => item.key))
  const values = new Map<string, string>()
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const row = line.trim()
    if (!row || row.startsWith("#")) continue
    const match = /^(?:export\s+)?([^\s=]+)\s*=\s*(.*)$/.exec(row)
    if (!match || !allowed.delete(match[1]))
      throw new Error("第 " + (i + 1) + " 行格式错误、变量重复或未声明")
    const [, key, raw] = match
    const quoted = /^(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(raw)
    if (!quoted && /^["']/.test(raw))
      throw new Error("第 " + (i + 1) + " 行引号不匹配")
    const value = quoted
      ? (quoted[1] ?? quoted[2])
      : raw.replace(/\s+#.*$/, "").trim()
    if (value.length > 8192 || value.includes("\0") || value.includes("\r"))
      throw new Error("第 " + (i + 1) + " 行变量过长或包含非法字符")
    values.set(key, value)
  }
  return values
}
