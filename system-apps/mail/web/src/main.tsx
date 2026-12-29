import {
  InnerPanelProvider,
  InnerPanelSlot,
} from "@/components/app-shell/inner-panel"
import { MailSession } from "@/features/mail/hooks/session"
import type { CSSProperties } from "react"
import { createRoot } from "react-dom/client"
import { createBrowserRouter, RouterProvider } from "react-router"
import { MotionConfig } from "motion/react"
import { Toaster } from "sonner"
import { SidebarProvider, Sidebar } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Mail } from "@/features/mail/components/mail"
import "./app/styles/globals.css"

const root = createRoot(document.getElementById("root")!)
// 内嵌时跟随工作台的 color-scheme，独立打开时跟随系统。
const darkMode = matchMedia("(prefers-color-scheme: dark)")
/** 同步初始主题及页面打开后的配色变化。 */
function syncTheme() {
  document.documentElement.classList.toggle("dark", darkMode.matches)
}
syncTheme()
darkMode.addEventListener("change", syncTheme)

/** Mount the mail only after the gateway recognizes the current browser. */
async function start() {
  root.render(
    <Skeleton role="status" aria-label="正在读取邮箱" className="m-4 h-24" />
  )
  let userId: string
  try {
    const session = await fetch("/api/session", { cache: "no-store" })
    if (!session.ok) throw new Error("邮箱会话不可用")
    const data = await session.json()
    userId = data.id
    if (data.tasks) document.documentElement.dataset.tasks = "enabled"
  } catch {
    root.render(
      <main className="flex flex-col items-center gap-4 p-6">
        <p role="alert">邮箱连接失败，请重试或从工作台重新打开。</p>
        <Button type="button" onClick={() => void start()}>
          重试
        </Button>
      </main>
    )
    return
  }
  root.render(
    <RouterProvider
      router={createBrowserRouter([
        {
          path: "/",
          element: (
            <MotionConfig reducedMotion="user">
              <TooltipProvider>
                <SidebarProvider
                  className="h-dvh min-h-0 overflow-hidden [--sidebar:var(--background)]"
                  style={
                    {
                      "--sidebar-width": "var(--sidebar-width-inner)",
                    } as CSSProperties
                  }
                >
                  <MailSession userId={userId} />
                  <InnerPanelProvider>
                    <Sidebar>
                      <InnerPanelSlot label="邮箱导航" />
                    </Sidebar>
                    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                      <Mail />
                    </main>
                  </InnerPanelProvider>
                </SidebarProvider>
                <Toaster theme="system" />
              </TooltipProvider>
            </MotionConfig>
          ),
        },
      ])}
    />
  )
}
void start()
