import { useId, useRef, useState } from "react"
import {
  ArrowUpRightIcon,
  EyeIcon,
  EyeOffIcon,
  EllipsisIcon,
} from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { toast } from "sonner"
import { DeleteConfirm } from "@/features/workbench/components/dialogs"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { PROTOCOLS } from "../../model/provider-presets"
import { modelApi, type Model, type ProviderDetail } from "../../api/model-api"
import { ProviderModelList } from "./provider-model-list"
import { CodexLoginField } from "./codex-login-field"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import type {
  ServiceEntry,
  useModelServices,
} from "../../hooks/use-model-services"
import {
  useProviderCatalog,
  type CatalogRow,
} from "../../hooks/use-provider-catalog"
import { ProviderIcon } from "./provider-icon"

/** 连接和目录始终同屏。仅在创建自定义连接时要求填写名称和协议。 */
export function ProviderPanel({
  service,
  state,
}: {
  service: ServiceEntry
  state: ReturnType<typeof useModelServices>
}) {
  const id = useId()
  const keyInput = useRef<HTMLInputElement>(null)
  const [reveal, setReveal] = useState(false)
  const [keyError, setKeyError] = useState("")
  const [remove, setRemove] = useState<Model | ProviderDetail>()
  const [deleteError, setDeleteError] = useState("")
  const { record, preset, name } = service
  const catalog = useProviderCatalog(service, state)
  const { loading, saving, apiKey, target, checking, checkResult, login } =
    catalog
  const busy = loading || saving || checking || login.pending
  const codex = service.presetId === "codex"
  const needsLogin = codex && !record?.credentialConfigured
  const custom = service.key === "custom"
  /** 在提交前定位缺失字段，公开目录可匿名浏览，启用模型仍需凭据。 */
  function valid(browse = false) {
    if (needsLogin) return false
    if (!catalog.name.trim()) {
      document.getElementById(id + "-name")?.focus()
      setKeyError("请填写服务商名称")
      return false
    }
    if (!codex) {
      let url: URL | undefined
      if (URL.canParse(catalog.baseUrl)) url = new URL(catalog.baseUrl)
      if (
        !url ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        /[?#\s]/.test(catalog.baseUrl)
      ) {
        document.getElementById(id + "-url")?.focus()
        setKeyError("请填写有效的 HTTP 或 HTTPS 地址")
        return false
      }
    }
    if (
      (catalog.ready || (browse && catalog.canBrowse)) &&
      !/\s/.test(apiKey.trim())
    )
      return true
    setKeyError(
      catalog.ready
        ? "API Key 不能包含空格"
        : catalog.changed && record?.credentialConfigured
          ? "更换地址后请重新输入 API Key"
          : "请先填写 API Key"
    )
    keyInput.current?.focus()
    return false
  }
  /** 改动连接后清除之前的验证结果。 */
  function reset(resetDrafts = false) {
    setKeyError("")
    catalog.resetFeedback(resetDrafts)
  }
  /** 仅在服务端提交成功后更新开关。 */
  function save(row?: CatalogRow, enabled = true) {
    if (enabled && !valid()) return
    setReveal(false)
    void catalog.save(row, enabled)
  }
  /** 发生冲突或删除后同步服务商及模型的版本。 */
  function reload() {
    state.providerList.reload()
    state.modelList.reload()
  }
  /** 显式刷新前校验连接并遮住输入的密钥。 */
  function refresh() {
    if (!valid(true)) return false
    setReveal(false)
    void catalog.refresh()
    return true
  }
  /** 删除已保存记录后重读列表，预设及远端候选仍由目录维护。 */
  async function confirmRemove() {
    if (!remove) return false
    const result = await state.saveAction.run((signal) =>
      modelApi.remove(
        "modelId" in remove ? "model" : "provider",
        remove,
        signal
      )
    )
    if (!result) return false
    if ("error" in result) {
      setDeleteError(result.error)
      toast.error(result.error)
      return false
    }
    reload()
    return true
  }
  const fields =
    "grid items-center gap-2 @md/panel:grid-cols-[1fr_minmax(16rem,55%)]"
  return (
    <section
      aria-label={name}
      className="@container/panel flex min-w-0 flex-col gap-8"
    >
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-4">
          <div className="flex min-w-0 items-center gap-2">
            <ProviderIcon presetId={service.presetId} className="size-7" />
            <h2 className="truncate text-lg font-semibold" title={name}>
              {name}
            </h2>
          </div>
          <div className="ml-auto flex items-center gap-3">
            {preset && "docs" in preset && (
              <a
                className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-ring"
                href={preset.docs}
                target="_blank"
                rel="noopener noreferrer"
              >
                模型文档{" "}
                <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
              </a>
            )}
            {record && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="更多操作"
                      disabled={busy}
                    />
                  }
                >
                  <EllipsisIcon aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {service.models.some((item) => !item.enabled) && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        移除停用记录
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {service.models
                          .filter((item) => !item.enabled)
                          .map((item) => (
                            <DropdownMenuItem
                              key={item.id}
                              onClick={() => setRemove(item)}
                            >
                              <span className="max-w-52 truncate">
                                {item.name}
                              </span>
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setRemove(record)}
                  >
                    {preset && preset.id !== "custom"
                      ? "清除服务商配置"
                      : "删除服务商"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </header>
        {custom && (
          <>
            <div className={fields}>
              <Label htmlFor={id + "-name"}>名称</Label>
              <Input
                id={id + "-name"}
                maxLength={100}
                disabled={busy}
                value={catalog.name}
                placeholder="自定义服务商名称"
                onChange={(e) => {
                  setKeyError("")
                  catalog.setName(e.target.value)
                }}
              />
            </div>
            <div className={fields}>
              <Label htmlFor={id + "-protocol"}>协议</Label>
              <Select
                items={PROTOCOLS}
                value={catalog.protocol}
                disabled={busy}
                onValueChange={(value) => {
                  if (value) {
                    reset(true)
                    catalog.setProtocol(value)
                  }
                }}
              >
                <SelectTrigger id={id + "-protocol"} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {PROTOCOLS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        {codex ? (
          <CodexLoginField
            id={id}
            login={login}
            connected={!needsLogin}
            onConnect={catalog.connectCodex}
            busy={busy}
          />
        ) : (
          <>
            {catalog.auth !== "none" && (
              <div className={fields}>
                <Label htmlFor={id + "-key"}>API Key</Label>
                <InputGroup>
                  <InputGroupInput
                    ref={keyInput}
                    id={id + "-key"}
                    type={reveal ? "text" : "password"}
                    autoComplete="new-password"
                    spellCheck={false}
                    maxLength={4096}
                    value={apiKey}
                    disabled={busy}
                    aria-invalid={!!keyError}
                    aria-describedby={keyError ? id + "-error" : undefined}
                    placeholder={
                      record?.credentialConfigured && !catalog.changed
                        ? "已配置，输入新密钥可替换"
                        : name + " API Key"
                    }
                    onChange={(e) => {
                      reset()
                      catalog.setKey(e.target.value)
                      if (!e.target.value) setReveal(false)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && apiKey.trim()) save()
                    }}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      type="button"
                      size="icon-xs"
                      aria-label={reveal ? "隐藏密钥" : "显示密钥"}
                      disabled={busy}
                      onClick={() => setReveal(!reveal)}
                    >
                      {reveal ? (
                        <EyeOffIcon aria-hidden="true" />
                      ) : (
                        <EyeIcon aria-hidden="true" />
                      )}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              </div>
            )}
            <div className={fields}>
              <Label htmlFor={id + "-url"}>
                {preset?.baseUrl && service.presetId !== "ollama"
                  ? "API 代理地址"
                  : "API 地址"}
              </Label>
              <Input
                id={id + "-url"}
                type="url"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                value={catalog.address}
                placeholder={preset?.baseUrl || "https://…"}
                onChange={(e) => {
                  reset(true)
                  catalog.setAddress(e.target.value)
                }}
              />
            </div>
          </>
        )}
        {keyError && (
          <p
            role="alert"
            id={id + "-error"}
            className="text-right text-xs text-destructive"
          >
            {keyError}
          </p>
        )}
        {!needsLogin && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">连通性检查</span>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {checkResult && (
                <span role="status" className="min-w-0 text-xs wrap-anywhere">
                  {checkResult.passed ? (
                    <Badge variant="success-light">{checkResult.message}</Badge>
                  ) : (
                    <span className="text-destructive">
                      {checkResult.message}
                    </span>
                  )}
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (valid()) void catalog.testConnection()
                }}
              >
                {checking && <Spinner aria-hidden="true" />}
                {checking
                  ? "检查中"
                  : checkResult?.passed === false
                    ? "重试检查"
                    : "检查"}
              </Button>
              {(apiKey || catalog.changed || record?.enabled === false) && (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => save()}
                >
                  {saving && !target?.id && <Spinner aria-hidden="true" />}
                  {record?.enabled === false ? "启用服务商" : "保存连接"}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
      {!needsLogin && (
        <ProviderModelList
          service={service}
          catalog={catalog}
          busy={busy}
          save={save}
          onRefresh={refresh}
          reload={reload}
        />
      )}
      {remove && (
        <DeleteConfirm
          open
          onOpenChange={(open) => {
            if (!open) {
              setRemove(undefined)
              setDeleteError("")
            }
          }}
          title={"modelId" in remove ? "移除模型记录" : "清除服务商配置"}
          description={
            "modelId" in remove
              ? "将删除「" +
                remove.name +
                "」的本地配置，目录中的模型仍可再次启用。"
              : "将删除「" + remove.name + "」的连接凭据及已保存的模型配置。"
          }
          error={deleteError}
          onReload={reload}
          onConfirm={confirmRemove}
        />
      )}
    </section>
  )
}
