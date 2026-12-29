import {
  InnerPanelProvider,
  InnerPanelSlot,
} from "@/components/app-shell/inner-panel"
import { AssetSession } from "@/features/assets/hooks/session"
import type { CSSProperties } from "react"
import { createRoot } from "react-dom/client"
import { createBrowserRouter, RouterProvider } from "react-router"
import { MotionConfig } from "motion/react"
import { Toaster } from "sonner"
import { SidebarProvider, Sidebar } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Assets } from "@/features/assets/components/assets"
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

/** 取得当前会话后加载资产，开发环境由本地服务提供会话。 */
async function start() {
  root.render(
    <Skeleton role="status" aria-label="正在读取资产" className="m-4 h-24" />
  )
  let userId: string
  try {
    const session = await fetch("/api/session", { cache: "no-store" })
    if (!session.ok) throw new Error("资产会话不可用")
    const data = await session.json()
    userId = data.id
  } catch {
    root.render(
      <main className="flex flex-col items-center gap-4 p-6">
        <p role="alert">
          {import.meta.env.DEV
            ? "无法连接本地资产服务，请确认已在资产项目根目录运行 pnpm dev。"
            : "资产连接失败，请重试或从工作台重新打开。"}
        </p>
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
                  <AssetSession userId={userId} />
                  <InnerPanelProvider>
                    <Sidebar>
                      <InnerPanelSlot label="资产导航" />
                    </Sidebar>
                    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                      <Assets />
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
