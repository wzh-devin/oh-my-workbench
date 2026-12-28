import { useState } from "react"
import { SearchIcon, XIcon } from "lucide-react"
import { Badge } from "@/components/reui/badge"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { EFFECT_ORDER } from "../model/format"
import type { ConfigInput, Manifest, UseGrant } from "../model/types"

const PERMISSION_FILTER = {
  ALL: "all",
  ENABLED: "enabled",
  DISABLED: "disabled",
} as const
type PermissionFilter =
  (typeof PERMISSION_FILTER)[keyof typeof PERMISSION_FILTER]

const permissionGrid =
  "grid min-w-0 gap-x-8 @xl/editor:grid-cols-2 @4xl/editor:grid-cols-3"

/** 部署表单统一编辑权限，范围筛选与跨应用调用授权相互独立。 */
export function PermissionScopes({
  manifest,
  availableUses,
  form,
  busy,
  onChange,
}: {
  manifest: Manifest
  availableUses: UseGrant[]
  form: ConfigInput
  busy: boolean
  onChange: (next: ConfigInput) => void
}) {
  const [permQuery, setPermQuery] = useState("")
  const [permFilter, setPermFilter] = useState<PermissionFilter>(
    PERMISSION_FILTER.ALL
  )

  const declared = manifest.scopes ?? []
  const enabledScopeCount = form.scopes.length
  const totalScopeCount = declared.length
  const disabledScopeCount = totalScopeCount - enabledScopeCount
  const keyword = permQuery.trim().toLowerCase()
  const filteredScopes = declared.filter((scope) => {
    const enabled = form.scopes.includes(scope.name)
    if (permFilter === PERMISSION_FILTER.ENABLED && !enabled) return false
    if (permFilter === PERMISSION_FILTER.DISABLED && enabled) return false
    return [scope.name, scope.title, scope.description].some((value) =>
      value?.toLowerCase().includes(keyword)
    )
  })

  /** 批量授权始终以完整声明为准，筛选只改变可见行。 */
  function setAllScopes(enabled: boolean) {
    onChange({
      ...form,
      scopes: enabled ? declared.map((scope) => scope.name).sort() : [],
    })
  }

  /** 只提交范围名称，顺序与服务端的配置对比规则一致。 */
  function toggle(name: string, checked: boolean) {
    const scopes = (
      checked
        ? [...form.scopes, name]
        : form.scopes.filter((value) => value !== name)
    ).sort()

    onChange({ ...form, scopes })
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {totalScopeCount > 0 && (
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {totalScopeCount > 4 && (
              <>
                <InputGroup className="min-w-0 flex-1 @xl/editor:max-w-64">
                  <InputGroupAddon>
                    <SearchIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={permQuery}
                    onChange={(event) => setPermQuery(event.target.value)}
                    placeholder="搜索权限"
                    aria-label="筛选权限范围"
                  />
                  {permQuery && (
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        type="button"
                        size="icon-xs"
                        aria-label="清空权限筛选"
                        onClick={() => setPermQuery("")}
                      >
                        <XIcon aria-hidden="true" />
                      </InputGroupButton>
                    </InputGroupAddon>
                  )}
                </InputGroup>
                <SegmentedSwitch<PermissionFilter>
                  className="@max-xl/editor:order-last @max-xl/editor:w-full @max-xl/editor:*:flex-1"
                  value={permFilter}
                  onValueChange={(value) => {
                    if (value) setPermFilter(value)
                  }}
                  aria-label="按授权状态筛选权限范围"
                >
                  <SegmentedSwitchItem value={PERMISSION_FILTER.ALL}>
                    全部{" "}
                    <span className="text-muted-foreground tabular-nums">
                      {totalScopeCount}
                    </span>
                  </SegmentedSwitchItem>
                  <SegmentedSwitchItem value={PERMISSION_FILTER.ENABLED}>
                    已授权{" "}
                    <span className="text-muted-foreground tabular-nums">
                      {enabledScopeCount}
                    </span>
                  </SegmentedSwitchItem>
                  <SegmentedSwitchItem value={PERMISSION_FILTER.DISABLED}>
                    未授权{" "}
                    <span className="text-muted-foreground tabular-nums">
                      {disabledScopeCount}
                    </span>
                  </SegmentedSwitchItem>
                </SegmentedSwitch>
              </>
            )}
            <div className="ml-auto flex items-center gap-1">
              {disabledScopeCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setAllScopes(true)}
                >
                  全部授权
                </Button>
              )}
              {enabledScopeCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setAllScopes(false)}
                >
                  全部撤销
                </Button>
              )}
            </div>
          </div>
          {filteredScopes.length === 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-center gap-2 border-t py-4 text-sm text-muted-foreground"
            >
              没有匹配的权限
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  setPermQuery("")
                  setPermFilter(PERMISSION_FILTER.ALL)
                }}
              >
                重置筛选
              </Button>
            </div>
          ) : (
            <ul className={permissionGrid}>
              {filteredScopes.map((scope) => {
                const titles = manifest.actions
                  ?.filter((action) => action.requires?.includes(scope.name))
                  .map((action) => {
                    const level = EFFECT_ORDER.find(
                      (item) => item.value === action.effect
                    )?.label
                    const enabled = action.requires?.every((name) =>
                      form.scopes.includes(name)
                    )
                    return (
                      action.title +
                      "（" +
                      level +
                      " · " +
                      (enabled ? "已授权" : "未授权") +
                      "）"
                    )
                  })

                const details = [scope.description, ...(titles ?? [])]
                  .filter(Boolean)
                  .join("\n")
                return (
                  <li key={scope.name} className="flex min-w-0 border-t py-2.5">
                    <Label
                      className="min-w-0 flex-1 cursor-pointer justify-between"
                      title={titles?.join("\n") || undefined}
                    >
                      <span className="flex min-w-0 flex-col gap-0.5 leading-snug wrap-anywhere">
                        {scope.title}
                        <span className="font-mono text-xs font-normal text-muted-foreground">
                          {scope.name}
                        </span>
                      </span>
                      <Switch
                        size="sm"
                        aria-description={details || undefined}
                        checked={form.scopes.includes(scope.name)}
                        onCheckedChange={(checked) =>
                          toggle(scope.name, checked)
                        }
                        disabled={busy}
                      />
                    </Label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      {!!manifest.uses?.length && (
        <section className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">跨应用后台调用</h3>
          <ul className={permissionGrid}>
            {manifest.uses.map((use) => {
              const grant = availableUses.find(
                (item) => item.appId === use.appId && item.mode === use.mode
              )
              return (
                <li
                  key={use.appId + "/" + use.mode}
                  className="flex min-w-0 border-t py-2.5"
                >
                  <Label className="min-w-0 flex-1 cursor-pointer has-disabled:cursor-not-allowed">
                    <span className="min-w-0 flex-1 font-mono text-xs wrap-anywhere">
                      {use.appId} / {use.mode}
                    </span>
                    <Badge variant={grant ? "outline" : "warning-light"}>
                      {grant
                        ? EFFECT_ORDER.find(
                            (item) => item.value === grant.effect
                          )?.label
                        : "未就绪"}
                    </Badge>
                    <Switch
                      size="sm"
                      disabled={busy || !grant}
                      aria-description={use.reason}
                      checked={!!grant && form.uses.includes(grant)}
                      onCheckedChange={(checked) => {
                        if (!grant) return
                        onChange({
                          ...form,
                          uses: checked
                            ? [...form.uses, grant]
                            : form.uses.filter((item) => item !== grant),
                        })
                      }}
                    />
                  </Label>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
