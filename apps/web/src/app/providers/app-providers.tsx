import { MotionConfig } from "motion/react"
import { Outlet } from "react-router"

import { TopProgressBar } from "@/components/navigation/top-progress-bar"
import { ThemeProvider } from "@/components/theme/theme-provider"
import { TodoSession } from "@/features/todos/hooks/session"
import { MailSession } from "@/features/mail/hooks/session"
import { AssetSession } from "@/features/assets/hooks/session"
import { disableMailPush } from "@/features/mail/model/push"
import { LEGACY_APP, type LegacyApp } from "@/features/auth/api/auth-api"
import { AuthProvider, useAuth } from "@/features/auth/hooks/auth-context"
import { Toaster } from "@/components/ui/sonner"

/** 业务入口移除时同步卸载会话监听和后台任务。 */
function BusinessSessions() {
  const { legacyApps } = useAuth()
  return (
    <>
      {legacyApps.includes(LEGACY_APP.TODOS) && <TodoSession />}
      {legacyApps.includes(LEGACY_APP.MAIL) && <MailSession />}
      {legacyApps.includes(LEGACY_APP.ASSETS) && <AssetSession />}
    </>
  )
}

/** 仅已安装的邮箱需要在注销前撤销推送。 */
async function beforeLogout(apps: LegacyApp[]) {
  if (apps.includes(LEGACY_APP.MAIL)) await disableMailPush()
}

/** 挂载平台级 Provider，并在认证后同步业务会话。 */
export function AppProviders() {
  return (
    <ThemeProvider>
      <MotionConfig reducedMotion="user">
        <TopProgressBar />
        <AuthProvider onBeforeLogout={beforeLogout}>
          <BusinessSessions />
          <Outlet />
        </AuthProvider>
        <Toaster
          position="top-center"
          offset={{ top: 66 }}
          mobileOffset={{ top: 58 }}
          toastOptions={{
            classNames: {
              toast: "items-center! gap-2! px-3! py-2!",
              icon: "ms-0! me-0!",
              title: "text-sm! leading-snug! font-medium!",
              description: "text-xs! leading-snug!",
            },
          }}
        />
      </MotionConfig>
    </ThemeProvider>
  )
}
