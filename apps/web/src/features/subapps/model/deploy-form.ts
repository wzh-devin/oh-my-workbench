import type {
  BuildDraft,
  ConfigInput,
  DeployDraft,
  EnvValueInput,
  Manifest,
} from "./types"

export const DATABASE_URL = "DATABASE_URL"
export const MAX_ENV_VARIABLES = 200

/** 校验网络目标的域名或单播 IPv4 地址及 TCP 端口。 */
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

/** 从 PostgreSQL 连接串提取部署目标，空串表示地址无效，其他格式需另填主机和端口。 */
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

/** 整份配置和授权只复用于同一制品或服务端确认兼容的来源。 */
export function configTarget(draft: DeployDraft | BuildDraft) {
  if ("revision" in draft)
    return {
      manifest: draft.manifest,
      current: draft.reuse ? draft.base : null,
    }
  return {
    manifest: draft.release.manifest,
    current: draft.base?.releaseId === draft.release.id ? draft.base : null,
  }
}

/** 按同一应用的最新快照逐项继承清单变量，密钥只提交沿用标记。 */
export function initialForm(draft: DeployDraft | BuildDraft): ConfigInput {
  const { base, defaults, availableUses } = draft
  const { manifest, current } = configTarget(draft)
  const previous = new Map(base?.env.map((item) => [item.key, item]))
  const env: EnvValueInput[] = (manifest.env ?? []).map(
    ({ key, stage, secret }) => {
      const saved = previous.get(key)
      const matches =
        saved && saved.stage === stage && saved.secret === !!secret
      return {
        key,
        value: matches && !secret ? saved.value : "",
        keep: Boolean(matches && secret && saved.hasValue),
      }
    }
  )
  if (current) {
    const declared = new Set(env.map((item) => item.key))
    for (const item of current.env) {
      if (!declared.has(item.key)) {
        env.push({
          key: item.key,
          value: item.secret ? "" : item.value,
          keep: item.secret && item.hasValue,
          secret: item.secret,
        })
      }
    }
  }
  // 掩码连接串无法在浏览器中解析。跨版本只带回首位的数据库目标，其余网络授权单独确认。
  let egress = current?.egress ?? []
  if (
    !current &&
    manifest.deploymentEgress &&
    env.some((item) => item.key === DATABASE_URL && item.keep)
  ) {
    egress = base?.egress?.slice(0, 1) ?? []
  }
  return {
    env,
    scopes: current?.scopes ?? [],
    egress,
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
  }
}

/** 手填与导入遵守同一套变量名约束，平台内部注入的名称不可覆盖。 */
function keyError(key: string, manifest: Manifest) {
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(key))
    return "请用大写字母开头，仅含大写字母、数字和下划线，最多 64 位"
  if (key === "PORT" || key.startsWith("OMW_")) return "平台保留的变量名"
  if (key === DATABASE_URL && !manifest.components.api)
    return "静态应用不能设置 DATABASE_URL"
}

/** 分别记录名称错误和缺值行，保留清单可选变量留空清除的语义。 */
export function envIssues(values: EnvValueInput[], manifest: Manifest) {
  const keyErrors = new Map<number, string>()
  const missing: number[] = []
  const seen = new Set<string>()
  values.forEach(({ key, value, keep }, i) => {
    const decl = manifest.env?.[i]
    if (!decl) {
      const reason = !key
        ? "请输入变量名"
        : (keyError(key, manifest) ??
          (seen.has(key) ? "变量名重复" : undefined))
      if (reason) keyErrors.set(i, reason)
    }
    if ((!decl || decl.required) && !keep && !value) missing.push(i)
    seen.add(key)
  })
  return { keyErrors, missing }
}

/** 本地解析完整文件后再合并，同名项保留属性，新增服务变量默认加密。 */
export function readEnv(
  text: string,
  current: EnvValueInput[],
  manifest: Manifest
) {
  const values = new Map<string, string>()
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const row = line.trim()
    if (!row || row.startsWith("#")) continue
    const match = /^(?:export\s+)?([^\s=]+)\s*=\s*(.*)$/.exec(row)
    if (!match) throw new Error("第 " + (i + 1) + " 行格式错误")
    const [, key, raw] = match
    const issue = keyError(key, manifest)
    if (issue || values.has(key))
      throw new Error("第 " + (i + 1) + " 行" + (issue ?? "变量名重复"))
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
  if (!values.size) throw new Error("文件中没有可导入的环境变量")
  const count = values.size
  const env = current
    .filter((item) => item.key || item.value)
    .map((item) => {
      const value = values.get(item.key)
      if (value === undefined) return item
      values.delete(item.key)
      return { ...item, value, keep: false }
    })
  if (env.length + values.size > MAX_ENV_VARIABLES)
    throw new Error("环境变量不能超过 " + MAX_ENV_VARIABLES + " 个")
  for (const [key, value] of values)
    env.push({
      key,
      value,
      keep: false,
      secret: Boolean(manifest.components.api),
    })
  return { env, count }
}
