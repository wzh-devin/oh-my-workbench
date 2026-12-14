import { useEffect, useId, useState, type FormEvent } from "react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { MailPushSettings } from "@/features/mail/components/push-settings"
import {
  loadMailPreferences,
  setMailNotifications,
  useMail,
} from "@/features/mail/model/store"
import { WorkbenchScreen } from "@/features/workbench/components/components"
import { personalProfileSchema } from "@/features/workbench/model/model"
import { updateWorkbench, useWorkbench } from "@/features/workbench/model/store"
import { AccountSecuritySettings } from "./account-security-settings"
import type { SettingsItem } from "./data"
import { GeneralSettings } from "./general-settings"
import { ProxySettings } from "./proxy-settings"
import { SettingGroup } from "./sections/setting-group"
import { SettingRow } from "./sections/setting-row"
import { SettingsSection } from "./sections/settings-section"
import { SystemSettings } from "./system-settings"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const PAGE_SWAP = { duration: 0.15, ease: REVEAL_EASE }

function initialsOf(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return "W"
  return [...trimmed].slice(0, 2).join("").toUpperCase()
}

/** macOS 风格个人资料设置。 */
function ProfileSettings() {
  const { data } = useWorkbench()
  const [name, setName] = useState(data.profile.name)
  const [email, setEmail] = useState(data.profile.email)
  const id = useId()

  const isDirty =
    name.trim() !== data.profile.name || email.trim() !== data.profile.email

  function save(event: FormEvent) {
    event.preventDefault()
    const result = personalProfileSchema.safeParse({
      name,
      email: email.trim(),
    })
    if (!result.success) {
      toast.error(result.error.issues[0]?.message ?? "请检查个人资料")
      return
    }
    if (updateWorkbench((current) => ({ ...current, profile: result.data }))) {
      setName(result.data.name)
      setEmail(result.data.email)
      toast.success("个人资料已保存")
    }
  }

  return (
    <form id={id} onSubmit={save} className="flex flex-col gap-3">
      <div className="flex items-center gap-3.5 rounded-xl bg-card p-4 ring-1 ring-border/75">
        <span
          aria-hidden="true"
          className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
        >
          {initialsOf(name)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold text-foreground">
            {name.trim() || "未设置名称"}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {email.trim() || "未填写联系邮箱"}
          </span>
        </div>
        {isDirty && <Badge variant="warning-light">未保存</Badge>}
      </div>

      <SettingsSection title="基本信息">
        <SettingGroup legend="个人资料">
          <SettingRow title="显示名称" labelFor={`${id}-name`}>
            <Input
              id={`${id}-name`}
              placeholder="输入显示名称"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={100}
              autoComplete="nickname"
            />
          </SettingRow>
          <SettingRow title="联系邮箱" labelFor={`${id}-email`} last>
            <Input
              id={`${id}-email`}
              placeholder="输入联系邮箱（选填）"
              value={email}
              type="email"
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
            />
          </SettingRow>
        </SettingGroup>
      </SettingsSection>

      <div className="flex items-center justify-end gap-2">
        {isDirty && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setName(data.profile.name)
              setEmail(data.profile.email)
            }}
          >
            重置
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!isDirty}>
          保存
        </Button>
      </div>
    </form>
  )
}

/** macOS 风格通知偏好设置。 */
function NotificationSettings() {
  const { data } = useWorkbench()
  const mail = useMail()
  useEffect(() => {
    if (mail.userId) void loadMailPreferences()
  }, [mail.userId])
  const id = useId()
  const options = [
    { key: "todos", label: "待办到期" },
    { key: "mail", label: "未读邮件" },
    { key: "connections", label: "连接异常" },
  ] as const

  return (
    <SettingsSection title="通知偏好">
      <SettingGroup legend="通知设置">
        {options.map(({ key, label }) => (
          <SettingRow key={key} title={label} labelFor={`${id}-${key}`}>
            <Switch
              id={`${id}-${key}`}
              checked={data.preferences.notifications[key]}
              disabled={
                key === "mail" &&
                (!mail.userId || mail.busyIds.includes("preferences"))
              }
              onCheckedChange={(checked) => {
                if (key === "mail") {
                  void setMailNotifications(checked)
                  return
                }
                updateWorkbench((current) => ({
                  ...current,
                  preferences: {
                    ...current.preferences,
                    notifications: {
                      ...current.preferences.notifications,
                      [key]: checked,
                    },
                  },
                }))
              }}
            />
          </SettingRow>
        ))}
        <MailPushSettings />
      </SettingGroup>
    </SettingsSection>
  )
}

/** macOS / Apple 设置风格容器：柔和浅灰画布 + 居中白色圆角分组列表 + 平滑分区切换。 */
export function SettingsPanel({ item }: { item: SettingsItem }) {
  return (
    <WorkbenchScreen title={item.label}>
      <div className="-m-4 flex min-h-full flex-1 justify-center bg-muted/35 px-6 py-8 dark:bg-muted/15">
        <div className="w-full max-w-2xl">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={item.value}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={PAGE_SWAP}
              className="flex flex-col gap-6"
            >
              {item.value === "general" && (
                <>
                  <GeneralSettings />
                  <SystemSettings />
                </>
              )}
              {item.value === "profile" && <ProfileSettings />}
              {item.value === "notifications" && <NotificationSettings />}
              {item.value === "proxy" && <ProxySettings />}
              {item.value === "security" && <AccountSecuritySettings />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </WorkbenchScreen>
  )
}
