import type { CSSProperties } from "react"
import { createRoot } from "react-dom/client"
import { createBrowserRouter, RouterProvider } from "react-router"
import { MotionConfig } from "motion/react"
import { Toaster } from "sonner"
import { SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Notes } from "@/features/notes/components/notes"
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

/** Mount the notebook only after the gateway recognizes the current browser. */
async function start() {
  root.render(
    <Skeleton role="status" aria-label="正在读取记事本" className="m-4 h-24" />
  )
  try {
    const session = await fetch("/api/session", { cache: "no-store" })
    if (!session.ok) throw new Error("记事本会话不可用")
  } catch {
    root.render(
      <main className="flex flex-col items-center gap-4 p-6">
        <p role="alert">记事本连接失败，请重试或从工作台重新打开。</p>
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
                  <Notes />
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
