import { useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router"
import { cn } from "cn"
import {
  ArrowRightIcon,
  BracesIcon,
  CheckIcon,
  CopyIcon,
  CpuIcon,
  GitCompareArrowsIcon,
  MemoryStickIcon,
  MoonIcon,
  SearchIcon,
  ShieldCheckIcon,
  XIcon,
  ZapIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Badge, type BadgeProps } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { OptionSelect } from "@/components/shared/option-select"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatDateTime } from "@/lib/format-date-time"
import { EFFECT_ORDER, STAGE_LABEL, formatRelative } from "../model/format"
import {
  ACTION_EFFECT,
  ENV_STAGE,
  VERSION_TAB,
  type ActionEffect,
  type EnvValue,
  type Manifest,
  type SubAppConfig,
} from "../model/types"

const PERMISSION_FILTER = {
  ALL: "all",
  ENABLED: "enabled",
  DISABLED: "disabled",
} as const
type PermissionFilter =
  (typeof PERMISSION_FILTER)[keyof typeof PERMISSION_FILTER]

const RESOURCE_LIMIT = {
  MEMORY_MIB: 4096,
  CPU_MILLI: 4000,
  IDLE_MINUTES: 1440,
} as const

type BadgeVariant = NonNullable<BadgeProps["variant"]>

const EFFECT_BADGE_VARIANT: Record<ActionEffect, BadgeVariant> = {
  [ACTION_EFFECT.READ]: "info-light",
  [ACTION_EFFECT.SENSITIVE]: "info-light",
  [ACTION_EFFECT.UPLOAD]: "warning-light",
  [ACTION_EFFECT.WRITE]: "warning-light",
  [ACTION_EFFECT.DESTRUCTIVE]: "destructive-light",
}

const EFFECT_LABEL = new Map(
  EFFECT_ORDER.map(({ value, label }) => [value, label])
)

type PermissionRow = {
  name: string
  enabled: boolean
  effect?: ActionEffect
  label?: string
  previousLabel?: string
  changed: boolean
  title?: string
  description?: string
}

/** 可点击复制的配置键值，悬停显示复制图标并在复制后短暂切换为勾选。 */
function CopyableText({
  value,
  label,
  className,
}: {
  value: string
  label: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [])

  /** 写入剪贴板并给出单次成功或失败反馈。 */
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`已复制${label}`)
      setCopied(true)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("无法写入剪贴板")
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={() => void copy()}
            aria-label={`复制${label} ${value}`}
            className={cn(
              "group/copy inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 text-start font-mono text-xs hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              className
            )}
          />
        }
      >
        <span className="truncate">{value}</span>
        {copied ? (
          <CheckIcon
            aria-hidden="true"
            className="size-3 shrink-0 text-success-foreground dark:text-success"
          />
        ) : (
          <CopyIcon
            aria-hidden="true"
            className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/copy:opacity-100 group-focus-visible/copy:opacity-100"
          />
        )}
      </TooltipTrigger>
      <TooltipContent>{copied ? "已复制" : `点击复制${label}`}</TooltipContent>
    </Tooltip>
  )
}

/** 渲染单个值在对比模式下的增删改差异标记。 */
function DiffValue({
  value,
  previous,
  changed,
  copyLabel,
  badgeVariant,
}: {
  value?: string
  previous?: string
  changed: boolean
  copyLabel?: string
  badgeVariant?: BadgeVariant
}) {
  const renderCurrent = () => {
    if (value === undefined) return null
    if (badgeVariant) {
      return <Badge variant={badgeVariant}>{value}</Badge>
    }
    if (copyLabel && value !== "（空）") {
      return (
        <CopyableText
          value={value}
          label={copyLabel}
          className="text-foreground"
        />
      )
    }
    return (
      <span
        className={cn(
          "min-w-0 text-sm whitespace-pre-wrap",
          value === "（空）" && "text-muted-foreground"
        )}
      >
        {value}
      </span>
    )
  }

  return (
    <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-1 tabular-nums">
      {changed && previous !== undefined && (
        <del className="text-xs whitespace-pre-wrap text-muted-foreground">
          {previous}
        </del>
      )}
      {value !== undefined && (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          {changed && previous !== undefined && (
            <ArrowRightIcon
              aria-label="变更为"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          )}
          {renderCurrent()}
        </span>
      )}
      {changed && previous === undefined && (
        <Badge variant="success-light">新增</Badge>
      )}
      {changed && value === undefined && (
        <Badge variant="destructive-light">移除</Badge>
      )}
    </span>
  )
}

/** 变量按可用宽度排成一至三列，密钥仅显示设置状态。 */
function VariablesCard({
  current,
  base,
  onlyChanged,
}: {
  current: SubAppConfig
  base?: SubAppConfig
  onlyChanged: boolean
}) {
  const rows = variableRows(current, base)
  const visible = onlyChanged ? rows.filter((row) => row.changed) : rows
  if (!visible.length) return null

  return (
    <Card className="min-w-0 gap-2.5">
      <CardHeader>
        <CardTitle>
          <h3 className="flex items-center gap-2 font-medium">
            <IconTile variant="outline" size="xs" aria-hidden="true">
              <BracesIcon />
            </IconTile>
            <span>环境变量</span>
            <Badge variant="outline" className="tabular-nums">
              {visible.length}
            </Badge>
          </h3>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid min-w-0 grid-cols-1 gap-x-6 @2xl/history:grid-cols-2 @5xl/history:grid-cols-3">
          {visible.map(
            ({ key, stage, secret, hasValue, previous, value, changed }) => (
              <div
                key={key}
                className="flex min-w-0 items-center justify-between gap-2 border-t py-2 text-sm wrap-anywhere"
              >
                <dt className="flex min-w-0 items-center gap-1.5">
                  <CopyableText
                    value={key}
                    label="变量名"
                    className="text-foreground"
                  />
                  {stage === ENV_STAGE.BUILD && (
                    <Badge variant="outline">{STAGE_LABEL[stage]}</Badge>
                  )}
                </dt>
                <dd className="flex max-w-[60%] min-w-0 items-center justify-end">
                  <DiffValue
                    value={value}
                    previous={previous}
                    changed={changed}
                    copyLabel={secret ? undefined : key}
                    badgeVariant={
                      secret
                        ? hasValue
                          ? "success-light"
                          : "warning-light"
                        : undefined
                    }
                  />
                </dd>
              </div>
            )
          )}
        </dl>
      </CardContent>
    </Card>
  )
}

/** 显示资源配额、上限和对比值。 */
function ResourceTile({
  label,
  value,
  previous,
  changed,
  percent,
  ceiling,
  toneClass,
  progressClass,
  icon,
  headerRight,
  footer,
}: {
  label: string
  value: string
  previous?: string
  changed: boolean
  percent?: number
  ceiling?: string
  toneClass: string
  progressClass?: string
  icon: React.ReactNode
  headerRight?: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5 border-t py-2">
      <div className="flex w-full items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <IconTile
            variant="soft"
            size="xs"
            aria-hidden="true"
            className={toneClass}
          >
            {icon}
          </IconTile>
          {label}
        </span>
        {headerRight ??
          (percent !== undefined ? (
            <span
              className={cn(
                "font-mono text-xs font-medium tabular-nums",
                toneClass
              )}
            >
              {percent}%
            </span>
          ) : null)}
      </div>
      <div className="flex w-full flex-wrap items-baseline justify-between gap-1.5 tabular-nums">
        <div className="flex flex-wrap items-baseline gap-1.5">
          {changed && previous && (
            <del className="text-xs text-muted-foreground">{previous}</del>
          )}
          <span className="text-lg font-semibold tracking-tight text-foreground">
            {value}
          </span>
        </div>
        {ceiling && (
          <span className="text-xs text-muted-foreground">{ceiling}</span>
        )}
      </div>
      {percent !== undefined ? (
        <Progress
          value={percent}
          aria-label={`${label}配额占比 ${percent}%`}
          className={cn("w-full gap-0", progressClass)}
        />
      ) : (
        footer
      )}
    </div>
  )
}

/** 查看各项资源配额，对比时可只展示变化项。 */
function ResourcesCard({
  current,
  base,
  onlyChanged,
}: {
  current: SubAppConfig
  base?: SubAppConfig
  onlyChanged: boolean
}) {
  const comparing = Boolean(base)
  const memValue = current.resources.memoryMiB
    ? `${current.resources.memoryMiB} MiB`
    : "默认"
  const memPrev = base
    ? base.resources.memoryMiB
      ? `${base.resources.memoryMiB} MiB`
      : "默认"
    : undefined
  const cpuValue = current.resources.cpuMilli
    ? `${current.resources.cpuMilli / 1000} 核`
    : "默认"
  const cpuPrev = base
    ? base.resources.cpuMilli
      ? `${base.resources.cpuMilli / 1000} 核`
      : "默认"
    : undefined
  const idleValue = current.resources.idleMinutes
    ? `${current.resources.idleMinutes} 分钟`
    : "不休眠"
  const idlePrev = base
    ? base.resources.idleMinutes
      ? `${base.resources.idleMinutes} 分钟`
      : "不休眠"
    : undefined

  const memChanged = comparing && memPrev !== memValue
  const cpuChanged = comparing && cpuPrev !== cpuValue
  const idleChanged = comparing && idlePrev !== idleValue
  if (onlyChanged && !memChanged && !cpuChanged && !idleChanged) return null

  const memPct = current.resources.memoryMiB
    ? Math.min(
        100,
        Math.round(
          (current.resources.memoryMiB / RESOURCE_LIMIT.MEMORY_MIB) * 100
        )
      )
    : undefined
  const cpuPct = current.resources.cpuMilli
    ? Math.min(
        100,
        Math.round(
          (current.resources.cpuMilli / RESOURCE_LIMIT.CPU_MILLI) * 100
        )
      )
    : undefined
  const autoSleep = Boolean(current.resources.idleMinutes)
  const idlePct = current.resources.idleMinutes
    ? Math.min(
        100,
        Math.round(
          (current.resources.idleMinutes / RESOURCE_LIMIT.IDLE_MINUTES) * 100
        )
      )
    : 100

  return (
    <Card className="min-w-0 gap-3">
      <CardHeader>
        <CardTitle>
          <h3 className="flex items-center gap-2 font-medium">
            <IconTile variant="outline" size="xs" aria-hidden="true">
              <CpuIcon />
            </IconTile>
            <span>资源配额</span>
          </h3>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 gap-3 @sm/history:grid-cols-3">
          {(!onlyChanged || memChanged) && (
            <ResourceTile
              label="内存"
              value={memValue}
              previous={memPrev}
              changed={memChanged}
              percent={memPct}
              ceiling="上限 4 GiB"
              toneClass="text-sky-600 dark:text-sky-400"
              progressClass="[&_[data-slot=progress-track]]:bg-sky-500/15 [&_[data-slot=progress-indicator]]:bg-sky-500 dark:[&_[data-slot=progress-indicator]]:bg-sky-400"
              icon={<MemoryStickIcon />}
              footer={
                <span className="text-xs text-muted-foreground">平台默认</span>
              }
            />
          )}

          {(!onlyChanged || cpuChanged) && (
            <ResourceTile
              label="CPU"
              value={cpuValue}
              previous={cpuPrev}
              changed={cpuChanged}
              percent={cpuPct}
              ceiling="上限 4 核"
              toneClass="text-violet-600 dark:text-violet-400"
              progressClass="[&_[data-slot=progress-track]]:bg-violet-500/15 [&_[data-slot=progress-indicator]]:bg-violet-500 dark:[&_[data-slot=progress-indicator]]:bg-violet-400"
              icon={<CpuIcon />}
              footer={
                <span className="text-xs text-muted-foreground">平台默认</span>
              }
            />
          )}

          {(!onlyChanged || idleChanged) && (
            <ResourceTile
              label="空闲休眠"
              value={idleValue}
              previous={idlePrev}
              changed={idleChanged}
              percent={idlePct}
              ceiling={autoSleep ? "上限 24 小时" : "常驻实例"}
              toneClass={
                autoSleep
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-teal-600 dark:text-teal-400"
              }
              progressClass={
                autoSleep
                  ? "[&_[data-slot=progress-track]]:bg-amber-500/15 [&_[data-slot=progress-indicator]]:bg-amber-500 dark:[&_[data-slot=progress-indicator]]:bg-amber-400"
                  : "[&_[data-slot=progress-track]]:bg-teal-500/15 [&_[data-slot=progress-indicator]]:bg-teal-500 dark:[&_[data-slot=progress-indicator]]:bg-teal-400"
              }
              icon={autoSleep ? <MoonIcon /> : <ZapIcon />}
              headerRight={
                <Badge variant={autoSleep ? "info-light" : "success-light"}>
                  {autoSleep ? "自动休眠" : "常驻运行"}
                </Badge>
              }
            />
          )}
        </div>
      </CardContent>
    </Card>
  )
}

/** 展示权限名称、授权状态和应用提供的说明。 */
function PermissionItem({
  row,
  comparing,
}: {
  row: PermissionRow
  comparing: boolean
}) {
  const effectLabel = row.effect
    ? (EFFECT_LABEL.get(row.effect) ?? row.effect)
    : undefined
  const badgeVariant: BadgeVariant =
    row.enabled && row.effect ? EFFECT_BADGE_VARIANT[row.effect] : "outline"

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="group/permission flex min-w-0 cursor-pointer items-center justify-between gap-2.5 border-t py-2 text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        }
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <span
            className={cn(
              "truncate font-mono text-xs group-hover/permission:underline",
              row.enabled ? "font-medium text-foreground" : "text-foreground/80"
            )}
          >
            {row.name}
          </span>
          {row.title && (
            <span className="truncate text-xs text-muted-foreground">
              {row.title}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <DiffValue
            value={row.label}
            previous={row.previousLabel}
            changed={comparing && row.changed}
            badgeVariant={row.label ? badgeVariant : undefined}
          />
        </div>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <PopoverHeader>
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle>{row.title || row.name}</PopoverTitle>
            <Badge variant={row.enabled ? "success-light" : "outline"}>
              {row.enabled ? "已授权" : "未授权"}
            </Badge>
          </div>
          {row.description && (
            <PopoverDescription>{row.description}</PopoverDescription>
          )}
        </PopoverHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <CopyableText
            value={row.name}
            label="权限名称"
            className="text-foreground"
          />
          {effectLabel && row.effect && (
            <Badge variant={EFFECT_BADGE_VARIANT[row.effect]}>
              {effectLabel}
            </Badge>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** 按权限名称、说明和授权状态筛选当前配置。 */
function PermissionsCard({
  rows,
  comparing,
  onlyChanged,
}: {
  rows: PermissionRow[]
  comparing: boolean
  onlyChanged: boolean
}) {
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<PermissionFilter>(PERMISSION_FILTER.ALL)

  const baseRows = useMemo(
    () => (onlyChanged ? rows.filter((row) => row.changed) : rows),
    [onlyChanged, rows]
  )
  const enabledCount = useMemo(
    () => baseRows.filter((row) => row.enabled).length,
    [baseRows]
  )
  const disabledCount = baseRows.length - enabledCount

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return baseRows.filter((row) => {
      if (filter === PERMISSION_FILTER.ENABLED && !row.enabled) return false
      if (filter === PERMISSION_FILTER.DISABLED && row.enabled) return false
      if (
        keyword &&
        !row.name.toLowerCase().includes(keyword) &&
        !(row.title ?? "").toLowerCase().includes(keyword) &&
        !(row.description ?? "").toLowerCase().includes(keyword)
      ) {
        return false
      }
      return true
    })
  }, [baseRows, filter, query])

  if (!baseRows.length) return null

  const showToolbar = baseRows.length > 4

  return (
    <Card className="min-w-0 gap-3">
      <CardHeader>
        <CardTitle>
          <h3 className="flex flex-wrap items-center gap-2 font-medium">
            <IconTile variant="outline" size="xs" aria-hidden="true">
              <ShieldCheckIcon />
            </IconTile>
            <span>应用权限</span>
            <Badge
              variant={enabledCount > 0 ? "success-light" : "outline"}
              className="tabular-nums"
            >
              {enabledCount} / {baseRows.length} 已授权
            </Badge>
          </h3>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {showToolbar && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <InputGroup className="w-full @sm/history:w-64">
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="筛选应用权限…"
                aria-label="筛选应用权限"
              />
              {query && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label="清空权限筛选"
                    onClick={() => setQuery("")}
                  >
                    <XIcon aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
            <SegmentedSwitch
              value={filter}
              onValueChange={(value) => {
                if (value) setFilter(value as PermissionFilter)
              }}
              aria-label="按授权状态筛选应用权限"
            >
              <SegmentedSwitchItem value={PERMISSION_FILTER.ALL}>
                <span>全部</span>
                <span className="text-muted-foreground tabular-nums">
                  {baseRows.length}
                </span>
              </SegmentedSwitchItem>
              <SegmentedSwitchItem value={PERMISSION_FILTER.ENABLED}>
                <span>已授权</span>
                <span className="text-muted-foreground tabular-nums">
                  {enabledCount}
                </span>
              </SegmentedSwitchItem>
              <SegmentedSwitchItem value={PERMISSION_FILTER.DISABLED}>
                <span>未授权</span>
                <span className="text-muted-foreground tabular-nums">
                  {disabledCount}
                </span>
              </SegmentedSwitchItem>
            </SegmentedSwitch>
          </div>
        )}

        {filtered.length === 0 ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-t py-4 text-sm text-muted-foreground"
          >
            <span>没有匹配的应用权限</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                setQuery("")
                setFilter(PERMISSION_FILTER.ALL)
              }}
            >
              重置筛选
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-x-6 @2xl/history:grid-cols-2 @5xl/history:grid-cols-3">
            {filtered.map((row) => (
              <PermissionItem key={row.name} row={row} comparing={comparing} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** 密钥只返回设置状态，版本对比时标明发生变化的作用范围。 */
function describeVariable(item: EnvValue, showScope: boolean) {
  const value = item.secret
    ? item.hasValue
      ? "已设置"
      : "未设置"
    : item.value || "（空）"
  if (!showScope) return value
  return (item.secret ? "密钥" : STAGE_LABEL[item.stage]) + " " + value
}

/** 保持当前配置的变量顺序，删除项排在末尾，列表和变更计数复用同一份差异规则。 */
function variableRows(current: SubAppConfig, base?: SubAppConfig) {
  const before = new Map(base?.env.map((item) => [item.key, item]))
  const after = new Map(current.env.map((item) => [item.key, item]))
  const keys = new Set([...after.keys(), ...before.keys()])
  return Array.from(keys, (key) => {
    const item = after.get(key)
    const old = before.get(key)
    const moved =
      !!item &&
      !!old &&
      (item.stage !== old.stage || item.secret !== old.secret)
    const value = item && describeVariable(item, moved)
    const previous = old && describeVariable(old, moved)
    return {
      key,
      stage: item?.stage ?? old?.stage,
      secret: item?.secret,
      hasValue: item?.hasValue,
      value,
      previous,
      changed: Boolean(base) && previous !== value,
    }
  })
}

/** 按权限范围和跨应用授权对齐，保留已移除的授权以便回看。 */
function collectPermissions(config: SubAppConfig) {
  const rows = new Map<
    string,
    { enabled: boolean; effect?: ActionEffect; label: string }
  >()
  for (const name of config.scopes) {
    rows.set("范围 / " + name, { enabled: true, label: "已授权" })
  }
  for (const grant of config.uses ?? []) {
    rows.set(`${grant.appId} / ${grant.mode}`, {
      enabled: true,
      effect: grant.effect,
      label: EFFECT_LABEL.get(grant.effect) ?? grant.effect,
    })
  }
  return rows
}

/** 汇总两个配置版本之间的差异总数，用于对比工具栏的即时提示。 */
function countConfigDiffs(current: SubAppConfig, base: SubAppConfig) {
  let diffs = variableRows(current, base).filter((row) => row.changed).length

  if (current.resources.memoryMiB !== base.resources.memoryMiB) diffs += 1
  if (current.resources.cpuMilli !== base.resources.cpuMilli) diffs += 1
  if (
    (current.resources.idleMinutes ?? 0) !== (base.resources.idleMinutes ?? 0)
  ) {
    diffs += 1
  }

  const currentPerms = collectPermissions(current)
  const basePerms = collectPermissions(base)
  const allPermNames = new Set([...currentPerms.keys(), ...basePerms.keys()])
  for (const name of allPermNames) {
    if (currentPerms.get(name)?.label !== basePerms.get(name)?.label) diffs += 1
  }

  return diffs
}

/** 用版本选择和对比操作直接控制下方的配置快照。 */
export function ConfigComparison({
  actions,
  configs,
  manifest,
}: {
  actions?: React.ReactNode
  configs: SubAppConfig[]
  manifest?: Manifest
}) {
  const [params, setParams] = useSearchParams()
  const [baseId, setBaseId] = useState<string | null>(null)
  const [onlyChanged, setOnlyChanged] = useState(false)
  const selected = params.get("config")
  const current = selected
    ? configs.find((c) => c.id === selected)
    : (configs.find((c) => c.live) ?? configs[0])
  if (!current)
    return (
      <div role="status" className="flex flex-wrap items-center gap-2">
        {actions}
        找不到指定的配置快照
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            setParams({ tab: VERSION_TAB.CONFIGS }, { replace: true })
          }
        >
          查看当前配置
        </Button>
      </div>
    )
  const base = configs.find((c) => c.id === baseId && c !== current)
  const diffCount = base ? countConfigDiffs(current, base) : 0
  const effectiveOnlyChanged = Boolean(base) && onlyChanged
  const options = configs.map((c) => ({
    value: c.id,
    label: "配置快照 #" + c.number + (c.live ? "（线上）" : ""),
  }))
  /** 优先与上一个版本对比，最早版本则与后一个版本对比。 */
  function toggleComparison(target: SubAppConfig) {
    const index = configs.indexOf(target)
    if (base) {
      setBaseId(null)
      setOnlyChanged(false)
    } else {
      setBaseId((configs[index + 1] ?? configs[index - 1]).id)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {!current.live && <Badge variant="outline">非线上配置</Badge>}
          {base && (
            <>
              <OptionSelect
                label="对比基准"
                options={options.map((option) => ({
                  ...option,
                  disabled: option.value === current.id,
                }))}
                value={base.id}
                onValueChange={setBaseId}
              />
              <ArrowRightIcon
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
            </>
          )}
          {configs.length > 1 ? (
            <OptionSelect
              label="查看配置"
              options={options}
              value={current.id}
              onValueChange={(value) => {
                if (value === base?.id) setBaseId(current.id)
                setParams(
                  { tab: VERSION_TAB.CONFIGS, config: value },
                  { replace: true }
                )
              }}
            />
          ) : (
            <div className="flex items-center gap-1.5">
              <Badge variant="outline" className="font-mono tabular-nums">
                配置快照 #{current.number}
              </Badge>
              {current.live && <Badge variant="success-light">线上</Badge>}
            </div>
          )}
          {base && (
            <Badge
              variant={diffCount > 0 ? "info-light" : "outline"}
              className="tabular-nums"
            >
              {diffCount > 0 ? `${diffCount} 项变更` : "无差异"}
            </Badge>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <time
                  dateTime={current.createdAt}
                  className="text-xs text-muted-foreground tabular-nums"
                />
              }
            >
              保存于 {formatDateTime(current.createdAt)}
            </TooltipTrigger>
            <TooltipContent>{formatRelative(current.createdAt)}</TooltipContent>
          </Tooltip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {configs.length > 1 && base && diffCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant={effectiveOnlyChanged ? "secondary" : "outline"}
              aria-pressed={effectiveOnlyChanged}
              onClick={() => setOnlyChanged((prev) => !prev)}
            >
              仅看变更
            </Button>
          )}
          {configs.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant={base ? "secondary" : "outline"}
              onClick={() => toggleComparison(current)}
            >
              <GitCompareArrowsIcon aria-hidden="true" />
              {base ? "退出对比" : "对比快照"}
            </Button>
          )}
          {actions}
        </div>
      </header>
      {effectiveOnlyChanged && diffCount === 0 ? (
        <Card>
          <CardContent className="text-center text-sm text-muted-foreground">
            当前显示的配置项没有差异。
          </CardContent>
        </Card>
      ) : (
        <ConfigSnapshot
          current={current}
          base={base}
          manifest={manifest}
          onlyChanged={effectiveOnlyChanged}
        />
      )}
    </div>
  )
}

/** 部署预览和配置历史共用只读快照，预览不读取或修改页面的版本选择。 */
export function ConfigSnapshot({
  current,
  base,
  manifest,
  onlyChanged = false,
}: {
  current: SubAppConfig
  base?: SubAppConfig
  manifest?: Manifest
  onlyChanged?: boolean
}) {
  const permissionMeta = new Map(
    manifest?.scopes?.map((scope) => ["范围 / " + scope.name, scope])
  )
  for (const use of manifest?.uses ?? []) {
    permissionMeta.set(use.appId + " / " + use.mode, {
      name: use.mode,
      title: use.reason,
    })
  }
  const grants = collectPermissions(current)
  const oldGrants = base && collectPermissions(base)
  const names = new Set([
    ...permissionMeta.keys(),
    ...grants.keys(),
    ...(oldGrants?.keys() ?? []),
  ])
  const permissionRows: PermissionRow[] = Array.from(names, (name) => {
    const cur = grants.get(name)
    const prev = oldGrants?.get(name)
    const meta = permissionMeta.get(name)
    return {
      name,
      enabled: Boolean(cur?.enabled),
      effect: cur?.effect,
      label: cur?.label ?? (meta ? "未授权" : undefined),
      previousLabel: prev?.label,
      changed: Boolean(base) && cur?.label !== prev?.label,
      title: meta?.title,
      description: meta?.description,
    }
  })

  return (
    <div
      key={`${current.id}-${base?.id ?? "none"}-${onlyChanged ? "diff" : "all"}`}
      className="grid min-w-0 items-start gap-4 motion-safe:animate-in motion-safe:duration-200 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)] motion-safe:fade-in-0"
    >
      <div className="flex min-w-0 flex-wrap items-start gap-4">
        <div className="@container/history min-w-0 flex-[1_1_28rem] empty:hidden">
          <VariablesCard
            current={current}
            base={base}
            onlyChanged={onlyChanged}
          />
        </div>
        <div className="@container/history min-w-0 flex-[1_1_28rem] empty:hidden">
          <ResourcesCard
            current={current}
            base={base}
            onlyChanged={onlyChanged}
          />
        </div>
      </div>
      <PermissionsCard
        rows={permissionRows}
        comparing={Boolean(base)}
        onlyChanged={onlyChanged}
      />
    </div>
  )
}
