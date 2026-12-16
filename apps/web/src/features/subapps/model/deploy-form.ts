import { EFFECT_ORDER } from "./format"
import {
  ENV_STAGE,
  STORAGE_KIND,
  SUB_APP_RUNTIME,
  type ActionSetting,
  type ConfigInput,
  type DeployDraft,
  type EnvStage,
  type Resources,
  type StorageKind,
} from "./types"

/** 向导里的一行变量；keep 表示沿用已保存的 secret。 */
export type EnvRow = {
  key: string
  stage: EnvStage
  secret: boolean
  required: boolean
  description: string
  declared: boolean
  value: string
  keep: boolean
  hasSaved: boolean
}

export type DeployForm = {
  env: EnvRow[]
  storageKind: StorageKind
  databaseUrl: string
  keepDatabaseUrl: boolean
  savedDatabaseHost: string
  egress: string[]
  resources: Required<Resources>
  actions: ActionSetting[]
}

const DEFAULT_RESOURCES: Required<Resources> = {
  memoryMiB: 256,
  cpuMilli: 500,
  idleMinutes: 30,
}

/** 由 release 的 manifest 与最近一次配置生成向导初值。 */
export function initialForm(draft: DeployDraft): DeployForm {
  const { manifest } = draft.release
  const base = draft.base
  const saved = new Map(base?.env.map((item) => [item.key, item]) ?? [])
  const dynamic = manifest.runtime !== SUB_APP_RUNTIME.STATIC
  const declaredKeys = new Set(manifest.env?.map((d) => d.key))
  const row = (
    key: string,
    stage: EnvStage,
    secret: boolean,
    declared: boolean,
    required = false,
    description = ""
  ): EnvRow => {
    const previous = saved.get(key)
    const hasSaved = !!previous && previous.secret === secret
    return {
      key,
      stage,
      secret,
      required,
      description,
      declared,
      value: hasSaved && !secret ? previous.value : "",
      keep: hasSaved && secret,
      hasSaved,
    }
  }
  const env = (manifest.env ?? []).map((d) =>
    row(d.key, d.stage, !!d.secret, true, !!d.required, d.description ?? "")
  )
  // A backend app keeps the extra runtime variables it had before.
  if (dynamic) {
    for (const item of base?.env ?? []) {
      if (!declaredKeys.has(item.key) && item.stage === ENV_STAGE.RUNTIME)
        env.push(row(item.key, item.stage, item.secret, false))
    }
  }
  const declaredActions = manifest.actions ?? []
  const savedActions = new Map(base?.actions?.map((a) => [a.mode, a]) ?? [])
  const savedHost =
    base?.storage.kind === STORAGE_KIND.POSTGRES
      ? base.storage.databaseHost
      : ""
  return {
    env,
    storageKind: dynamic
      ? (base?.storage.kind ?? STORAGE_KIND.SQLITE)
      : STORAGE_KIND.NONE,
    databaseUrl: "",
    keepDatabaseUrl: !!savedHost,
    savedDatabaseHost: savedHost,
    // Saved hosts plus any the release newly declares. The database host is added by the
    // server; listing it here would make it look removable.
    egress: [
      ...new Set([...(base?.egress ?? []), ...(manifest.egress ?? [])]),
    ].filter((host) => host !== savedHost),
    resources: {
      memoryMiB:
        base?.resources.memoryMiB ||
        manifest.resources?.memoryMiB ||
        DEFAULT_RESOURCES.memoryMiB,
      cpuMilli:
        base?.resources.cpuMilli ||
        manifest.resources?.cpuMilli ||
        DEFAULT_RESOURCES.cpuMilli,
      idleMinutes:
        base?.resources.idleMinutes ??
        manifest.resources?.idleMinutes ??
        DEFAULT_RESOURCES.idleMinutes,
    },
    actions: declaredActions.map(
      (d) =>
        savedActions.get(d.mode) ?? {
          mode: d.mode,
          enabled: true,
          effect: d.effect,
        }
    ),
  }
}

/** 必填但没有值的变量。 */
export function missingRequired(form: DeployForm) {
  return form.env
    .filter((row) => row.required && !row.keep && !row.value.trim())
    .map((row) => row.key)
}

/** 级别只能调严：返回不低于声明级别的选项。 */
export function effectOptions(declared: string) {
  const rank = EFFECT_ORDER.find((e) => e.value === declared)?.rank ?? 0
  return EFFECT_ORDER.filter((e) => e.rank >= rank)
}

/** 转成部署接口的配置。 */
export function toConfigInput(form: DeployForm): ConfigInput {
  return {
    env: form.env.map((row) => ({
      key: row.key,
      stage: row.stage,
      secret: row.secret,
      value: row.keep ? "" : row.value,
      keep: row.keep,
    })),
    storage: {
      kind: form.storageKind,
      databaseUrl: form.keepDatabaseUrl ? "" : form.databaseUrl.trim(),
      keepDatabaseUrl:
        form.storageKind === STORAGE_KIND.POSTGRES && form.keepDatabaseUrl,
    },
    egress: form.egress,
    resources: form.resources,
    actions: form.actions,
  }
}

/** 与上一个配置版本相比的变化，用一行文字描述每一项。 */
export function configChanges(draft: DeployDraft, form: DeployForm): string[] {
  const base = draft.base
  if (!base) return ["首次部署，生成配置 v1"]
  const changes: string[] = []
  const before = new Map(base.env.map((item) => [item.key, item]))
  for (const row of form.env) {
    const old = before.get(row.key)
    const has = row.keep || row.value.trim() !== ""
    if (!old && has) changes.push(`+ 变量 ${row.key}`)
    else if (old && !has) changes.push(`- 变量 ${row.key}`)
    else if (old && has && !row.keep && (row.secret || old.value !== row.value))
      changes.push(`~ 变量 ${row.key}`)
    before.delete(row.key)
  }
  for (const key of before.keys()) changes.push(`- 变量 ${key}`)
  if (
    form.storageKind !== base.storage.kind ||
    (form.storageKind === STORAGE_KIND.POSTGRES && !form.keepDatabaseUrl)
  )
    changes.push(
      `~ 存储改为${form.storageKind === STORAGE_KIND.POSTGRES ? "自有 Postgres" : form.storageKind === STORAGE_KIND.SQLITE ? "托管 SQLite" : "不使用存储"}`
    )
  const oldEgress = new Set(
    (base.egress ?? []).filter((h) => h !== form.savedDatabaseHost)
  )
  for (const host of form.egress)
    if (!oldEgress.has(host)) changes.push(`+ 出口 ${host}`)
  for (const host of oldEgress)
    if (!form.egress.includes(host)) changes.push(`- 出口 ${host}`)
  const oldActions = new Map(base.actions?.map((a) => [a.mode, a]) ?? [])
  for (const action of form.actions) {
    const old = oldActions.get(action.mode)
    if (!old) changes.push(`+ action ${action.mode}`)
    else if (old.enabled !== action.enabled || old.effect !== action.effect)
      changes.push(`~ action ${action.mode}`)
  }
  return changes
}
