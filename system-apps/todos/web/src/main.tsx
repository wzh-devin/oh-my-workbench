import type { CSSProperties } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router"
import { MotionConfig } from "motion/react"
import { Toaster } from "sonner"
import { SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Todos } from "@/features/todos/components/todos"
import { startSession } from "@/features/todos/model/session"
import "./app/styles/globals.css"

const root = createRoot(document.getElementById("root")!)
// 内嵌时由工作台 iframe 的 color-scheme 决定，独立窗口沿用系统偏好。
const darkMode = matchMedia("(prefers-color-scheme: dark)")
/** 同步初始主题和页面打开后的配色变化。 */
function syncTheme() {
  document.documentElement.classList.toggle("dark", darkMode.matches)
}
syncTheme()
darkMode.addEventListener("change", syncTheme)

/** 网关确认会话后，在沿用工作台二级导航宽度的布局中挂载待办。 */
async function start() {
  root.render(
    <Skeleton role="status" aria-label="正在读取待办" className="m-4 h-24" />
  )
  try {
    await startSession()
  } catch {
    root.render(
      <main className="flex flex-col items-center gap-4 p-6">
        <p role="alert">待办连接失败，请重试或从工作台重新打开。</p>
        <Button type="button" onClick={() => void start()}>
          重试
        </Button>
      </main>
    )
    return
  }
  root.render(
    <BrowserRouter>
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
            <Todos />
          </SidebarProvider>
          <Toaster theme="system" />
        </TooltipProvider>
      </MotionConfig>
    </BrowserRouter>
  )
}
void start()
