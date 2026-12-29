import { useEffect, useId, useState } from "react"
import { BellRingIcon, MailPlusIcon, MonitorIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { FieldHelp } from "@/features/settings/components/sections/field-help"
import { SettingRow } from "@/features/settings/components/sections/setting-row"
import { EmptyState } from "@/features/workbench/components/components"
import {
  disableMailPush,
  enableMailPush,
  pushSupported,
  readMailPush,
} from "../model/push"
import {
  loadMailPreferences,
  saveMailAccount,
  setMailNotifications,
  useMail,
} from "../model/store"
import { MailProviderIcon } from "./mail-provider-icon"

/** 独立检查此浏览器的订阅，只有用户主动打开开关时才申请通知权限。 */
function BrowserNotifications({ active }: { active: boolean }) {
  const id = useId()
  const supported = pushSupported()
  const [config, setConfig] =
    useState<Awaited<ReturnType<typeof readMailPush>>>()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!supported || pending) return
    const controller = new AbortController()
    setFailed(false)
    void readMailPush(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setConfig(value)
      },
      () => {
        if (!controller.signal.aborted) setFailed(true)
      }
    )
    // 从站点设置回来后重新读取权限与订阅，不自动申请权限。
    const refresh = () => setAttempt((previous) => previous + 1)
    window.addEventListener("focus", refresh)
    return () => {
      window.removeEventListener("focus", refresh)
      controller.abort()
    }
  }, [attempt, pending, supported])

  const subscribed = !!config?.subscribed
  let unavailable = ""
  let help =
    "开启后，即使关闭邮箱页面，这台设备也能通过当前浏览器接收新邮件提醒。"
  if (!supported) {
    unavailable = "浏览器不支持"
    help = "请使用支持网页推送的浏览器，通过 HTTPS 或本机地址打开邮箱。"
  } else if (config && !config.publicKey) {
    unavailable = "服务未配置"
    help =
      "当前服务未配置网页推送。配置 VAPID 公钥、私钥和联系地址后，即可在此浏览器开启系统通知。"
  } else if (Notification.permission === "denied") {
    unavailable = "权限已阻止"
    help = "请在浏览器的站点设置中允许通知，然后返回此页。"
  } else if (!active) {
    unavailable = "已暂停"
    help = "开启新邮件提醒后，系统通知将按此浏览器的订阅设置发送。"
  }

  /** 订阅成功后才改变开关，授权被拒绝时保留重试入口。 */
  async function toggle() {
    if (!config || pending) return
    setPending(true)
    try {
      if (subscribed) await disableMailPush()
      else await enableMailPush(config.publicKey)
      setConfig({ ...config, subscribed: !subscribed })
      toast.success(subscribed ? "系统通知已关闭" : "系统通知已开启")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "系统通知设置失败")
    } finally {
      setPending(false)
    }
  }

  return (
    <SettingRow
      title="系统通知"
      icon={<MonitorIcon />}
      labelFor={config && !failed ? id : undefined}
      help={help}
      status={
        pending ? (
          <span role="status" className="text-xs text-muted-foreground">
            处理中
          </span>
        ) : failed ? (
          <Badge variant="destructive-light" role="alert">
            读取失败
          </Badge>
        ) : (
          unavailable && (
            <Badge variant="outline" role="status">
              {unavailable}
            </Badge>
          )
        )
      }
    >
      {failed ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setAttempt(attempt + 1)}
        >
          重试
        </Button>
      ) : supported && !config ? (
        <Skeleton
          className="h-5 w-8"
          role="status"
          aria-label="正在检查系统通知"
        />
      ) : (
        <Switch
          id={id}
          aria-label="系统通知"
          checked={subscribed}
          disabled={pending || (!subscribed && !!unavailable)}
          onCheckedChange={() => void toggle()}
        />
      )}
    </SettingRow>
  )
}

/** 分开管理全局提醒、当前浏览器的系统通知和每个邮箱的来信偏好。 */
export function MailNotificationSettings({ onAdd }: { onAdd: () => void }) {
  const id = useId()
  const { overview, busyIds, userId } = useMail()
  const { accounts, notificationsEnabled } = overview
  const [loaded, setLoaded] = useState<boolean>()
  const saving = busyIds.includes("preferences")
  useEffect(() => {
    if (saving || loaded !== undefined) return
    const controller = new AbortController()
    void loadMailPreferences(controller.signal).then((ok) => {
      if (!controller.signal.aborted) setLoaded(ok)
    })
    return () => controller.abort()
  }, [userId, loaded, saving])

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6 sm:py-10">
        <section
          className="flex flex-col gap-3"
          aria-labelledby={`${id}-methods`}
        >
          <h2
            id={`${id}-methods`}
            className="text-base font-semibold tracking-tight"
          >
            通知方式
          </h2>
          <Card>
            <CardContent className="flex flex-col gap-4">
              <SettingRow
                title="新邮件提醒"
                icon={<BellRingIcon />}
                labelFor={loaded ? id : undefined}
                help="控制所有邮箱的工作台提醒和系统推送。关闭后仍会同步邮件，并保留每个邮箱的通知设置。"
                status={
                  saving ? (
                    <span
                      role="status"
                      className="text-xs text-muted-foreground"
                    >
                      保存中
                    </span>
                  ) : (
                    loaded === false && (
                      <Badge variant="destructive-light" role="alert">
                        读取失败
                      </Badge>
                    )
                  )
                }
              >
                {loaded === undefined ? (
                  <Skeleton
                    className="h-5 w-8"
                    role="status"
                    aria-label="正在读取通知偏好"
                  />
                ) : loaded ? (
                  <Switch
                    id={id}
                    aria-label="新邮件提醒"
                    checked={notificationsEnabled}
                    disabled={saving}
                    onCheckedChange={(checked) =>
                      void setMailNotifications(checked)
                    }
                  />
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setLoaded(undefined)}
                  >
                    重试
                  </Button>
                )}
              </SettingRow>
              <Separator />
              <BrowserNotifications active={!!loaded && notificationsEnabled} />
            </CardContent>
          </Card>
        </section>
        <section
          className="flex flex-col gap-3"
          aria-labelledby={`${id}-accounts`}
        >
          <div className="flex items-center gap-1">
            <h2
              id={`${id}-accounts`}
              className="text-base font-semibold tracking-tight"
            >
              按邮箱设置
            </h2>
            <FieldHelp label="按邮箱设置">
              选择需要提醒的邮箱。首次同步的历史邮件不会触发提醒。关闭新邮件提醒后，这些选择会保留。
            </FieldHelp>
            {loaded && !notificationsEnabled && accounts.length > 0 && (
              <Badge variant="outline">已暂停</Badge>
            )}
            {accounts.length > 0 && (
              <Button
                type="button"
                className="ml-auto"
                size="sm"
                variant="outline"
                onClick={onAdd}
              >
                <PlusIcon aria-hidden="true" data-icon="inline-start" />
                添加邮箱
              </Button>
            )}
          </div>
          <Card>
            {accounts.length === 0 ? (
              <EmptyState
                title="还没有邮箱账号"
                icon={MailPlusIcon}
                action="添加邮箱"
                onAction={onAdd}
              />
            ) : (
              <CardContent>
                <ul className="divide-y">
                  {accounts.map((account) => {
                    const busy = busyIds.includes(account.id)
                    const switchId = `${id}-account-${account.id}`
                    return (
                      <li
                        key={account.id}
                        className="flex min-w-0 items-center gap-3 py-4 first:pt-0 last:pb-0"
                      >
                        <Label
                          htmlFor={switchId}
                          className="min-w-0 flex-1 cursor-pointer gap-3"
                        >
                          <IconTile size="sm" variant="outline">
                            <MailProviderIcon provider={account.provider} />
                          </IconTile>
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="truncate leading-5">
                              {account.name}
                            </span>
                            <span className="truncate text-xs font-normal text-muted-foreground">
                              {account.email}
                            </span>
                          </span>
                        </Label>
                        {busy ? (
                          <span
                            role="status"
                            className="text-xs text-muted-foreground"
                          >
                            保存中
                          </span>
                        ) : (
                          !account.enabled && (
                            <Badge variant="outline">已暂停同步</Badge>
                          )
                        )}
                        <Switch
                          id={switchId}
                          checked={account.notifyEnabled}
                          disabled={busy}
                          onCheckedChange={(notifyEnabled) =>
                            void saveMailAccount(
                              {
                                name: account.name,
                                version: account.version,
                                notifyEnabled,
                              },
                              account.id
                            )
                          }
                        />
                      </li>
                    )
                  })}
                </ul>
              </CardContent>
            )}
          </Card>
        </section>
      </div>
    </div>
  )
}
