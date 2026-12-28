import { useId } from "react"
import { AnimatePresence, motion } from "motion/react"
import { Switch } from "@/components/ui/switch"
import { WorkbenchScreen } from "@/features/workbench/components/components"
import { updateWorkbench, useWorkbench } from "@/features/workbench/model/store"
import { AccountSecuritySettings } from "./account-security-settings"
import type { SettingsItem } from "./data"
import { GeneralSettings } from "./general-settings"
import { ProfileSettings } from "./profile-settings"
import { SettingGroup } from "./sections/setting-group"
import { SettingRow } from "./sections/setting-row"
import { SettingsSection } from "./sections/settings-section"
import { SubAppOrderSettings } from "./sub-app-order-settings"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const PAGE_SWAP = { duration: 0.15, ease: REVEAL_EASE }

/** macOS 风格通知偏好设置。 */
function NotificationSettings() {
  const { data } = useWorkbench()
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
              onCheckedChange={(checked) => {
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
      </SettingGroup>
    </SettingsSection>
  )
}

/** 按当前设置分区展示对应的偏好和账号操作。 */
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
                  <SubAppOrderSettings />
                </>
              )}
              {item.value === "profile" && <ProfileSettings />}
              {item.value === "notifications" && <NotificationSettings />}
              {item.value === "security" && <AccountSecuritySettings />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </WorkbenchScreen>
  )
}
