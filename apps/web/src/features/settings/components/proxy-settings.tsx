import { type FormEvent, useId, useState } from "react"
import {
  EyeIcon,
  EyeOffIcon,
  GlobeIcon,
  NetworkIcon,
  RefreshCwIcon,
  UnplugIcon,
} from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { PROXY_SERVICES, type ProxyService } from "../api/proxy-settings"
import { useProxySettings } from "../hooks/use-proxy-settings"
import { SettingGroup } from "./sections/setting-group"
import { SettingRow } from "./sections/setting-row"
import { SettingsSection } from "./sections/settings-section"

/** 按服务独立配置代理；编辑时不回填凭证，恢复直连需要显式操作。 */
export function ProxySettings({
  highlighted = false,
}: {
  highlighted?: boolean
}) {
  const { proxies, status, pending, reload, save } = useProxySettings()
  const [editing, setEditing] = useState<ProxyService | null>(null)
  const [address, setAddress] = useState("")
  const [showAddress, setShowAddress] = useState(false)
  const id = useId()
  const target = proxies.find((proxy) => proxy.service === editing)
  const label = PROXY_SERVICES.find(
    (service) => service.value === editing
  )?.label

  /** 关闭编辑器即清除地址草稿，避免代理凭证留在页面状态。 */
  const close = () => {
    setEditing(null)
    setAddress("")
    setShowAddress(false)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (target && address.trim() && (await save(target, address))) close()
  }

  return (
    <>
      <div aria-busy={status === "loading"}>
        <SettingsSection
          id="settings-proxy"
          title="网络代理"
          icon={<NetworkIcon />}
          highlighted={highlighted}
          action={
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={status === "loading" || pending}
              onClick={reload}
            >
              <RefreshCwIcon
                className={cn(
                  "size-3",
                  status === "loading" && "animate-spin"
                )}
                aria-hidden="true"
              />
              {status === "error" ? "重试" : "刷新"}
            </Button>
          }
        >
          <SettingGroup legend="网络代理设置">
            {PROXY_SERVICES.map((service, index) => {
              const setting = proxies.find(
                (proxy) => proxy.service === service.value
              )
              return (
                <SettingRow
                  key={service.value}
                  title={service.label}
                  icon={<GlobeIcon />}
                  last={index === PROXY_SERVICES.length - 1}
                >
                  <div className="flex w-full min-w-0 items-center gap-2">
                    {!setting ? (
                      status === "loading" ? (
                        <Skeleton
                          className="h-7 w-full rounded-lg"
                          aria-label={`正在读取${service.label}代理`}
                        />
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )
                    ) : (
                      <>
                        <Badge
                          variant={
                            setting.configured ? "success-light" : "outline"
                          }
                        >
                          {setting.configured ? "代理" : "直连"}
                        </Badge>
                        <span
                          className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
                          title={setting.address || "直连"}
                        >
                          {setting.address || "—"}
                        </span>
                        {setting.configured && (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={status !== "ready" || pending}
                            aria-label={`恢复${service.label}直连`}
                            onClick={() => void save(setting, "")}
                          >
                            <UnplugIcon className="size-3" aria-hidden="true" />
                            直连
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          aria-label={`配置${service.label}代理`}
                          disabled={status !== "ready" || pending}
                          onClick={() => {
                            setAddress("")
                            setShowAddress(false)
                            setEditing(service.value)
                          }}
                        >
                          配置
                        </Button>
                      </>
                    )}
                  </div>
                </SettingRow>
              )
            })}
          </SettingGroup>
        </SettingsSection>
      </div>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !pending) close()
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          showCloseButton={!pending}
          className="sm:max-w-sm"
        >
          <DialogHeader>
            <div className="flex items-center gap-2 pr-6">
              <NetworkIcon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <DialogTitle>{label}代理</DialogTitle>
            </div>
          </DialogHeader>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor={id}>代理地址</FieldLabel>
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <NetworkIcon className="size-3.5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={id}
                  type={showAddress ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="输入代理地址"
                  value={address}
                  maxLength={2048}
                  disabled={pending}
                  onChange={(event) => setAddress(event.target.value)}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label={showAddress ? "隐藏代理地址" : "显示代理地址"}
                    onClick={() => setShowAddress((prev) => !prev)}
                  >
                    {showAddress ? (
                      <EyeOffIcon className="size-3.5" aria-hidden="true" />
                    ) : (
                      <EyeIcon className="size-3.5" aria-hidden="true" />
                    )}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </Field>
            <DialogFooter>
              {target?.configured && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="mr-auto text-muted-foreground"
                  disabled={pending || status !== "ready"}
                  onClick={async () => {
                    if (await save(target, "")) close()
                  }}
                >
                  恢复直连
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={close}
              >
                取消
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={pending || status !== "ready" || !address.trim()}
              >
                {pending && <Spinner className="size-3.5" />}
                {pending ? "保存中…" : "保存"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
