"use client"

import { useViewMotion } from "@workbench/ui/use-view-motion"
import { type ReactNode } from "react"
import { AppIcon } from "@/features/subapps/components/app-icon"
import { useSidebarApps } from "@/features/subapps/model/navigation"

import { useLocation, useMatch } from "react-router"
import { AGENT_SETTINGS_ITEMS } from "@/features/agent/settings"

import { SidebarInset, useSidebar } from "@/components/ui/sidebar"

import { AppHeader } from "./app-header"
import { AppSidebar } from "./app-sidebar"
import { HeaderActionsProvider, HeaderActionsSlot } from "./header-actions"
import { INNER_NAV, NAV_ITEMS } from "./data"
import { InnerPanelProvider, InnerPanelSlot } from "./inner-panel"
import { InnerSidebar, InnerSidebarProvider } from "./inner-sidebar"
import { InnerSidebarContent } from "./inner-sidebar-content"
import { DetailPanelProvider, DetailPanelSlot } from "./detail-panel"
import { InnerSidebarRailToggle } from "./inner-sidebar-rail-toggle"

// ── App Shell ──

/** Match each sidebar section and its nested routes, with an exact match for the root. */
function isSectionActive(href: string, pathname: string) {
  return href === "/"
    ? pathname === "/"
    : pathname === href || pathname.startsWith(`${href}/`)
}

/** 主侧栏和移动抽屉共用导航，桌面内嵌页由子应用提供顶栏和二级导航。 */
export function AppShellContent({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation()
  const { isMobile } = useSidebar()
  const embedded = useMatch("/apps/run/:installation") !== null
  // 设置分区和会话在各自的内容区过渡。只跟踪导航参数，输入搜索词时保留当前画面。
  const section = pathname.startsWith("/settings/")
    ? "/settings"
    : pathname.startsWith("/agent/chat/")
      ? "/agent"
      : pathname
  const params = new URLSearchParams(search)
  const page = useViewMotion(
    embedded || section === "/agent"
      ? null
      : JSON.stringify([
          section,
          params.get("view"),
          params.get("tab"),
          params.get("workspace"),
        ])
  )
  // 手机上主菜单入口在工作台顶栏中，桌面端则把刷新入口移到常驻侧栏。
  const showHeader = !embedded || isMobile

  const { apps } = useSidebarApps()
  const subApps = apps.map((entry) => ({
    id: entry.id,
    href: `/apps/run/${entry.installation}`,
    label: entry.name,
    icon: <AppIcon app={entry} />,
    pageActions: true,
  }))
  // 直接进入子应用时，目录加载期间不能误选父路径 /apps 并挤出管理侧栏。
  const activeItem = (embedded ? subApps : NAV_ITEMS).find((n) =>
    isSectionActive(n.href, pathname)
  )
  const activeNav = activeItem?.id ?? ""
  const activeLabel = activeItem?.label ?? ""

  const nav = embedded ? undefined : INNER_NAV[activeNav]
  // A section with no INNER_NAV entry has no secondary panel at all
  // (Connections): no aside, no rail toggle, no copy in the phone drawer.
  const hasPanel = nav !== undefined
  // The panel item the route opens, where items are routes (Settings).
  const activePage =
    nav?.sections
      .flatMap((s) => s.items)
      .find((item) => item.href === pathname) ??
    (activeNav === "agent"
      ? AGENT_SETTINGS_ITEMS.find((item) => item.href === pathname)
      : undefined)

  // Keyed by section so the panel resets to that section's default item. A
  // section that owns its panel (pagePanel in INNER_NAV) gets an empty slot
  // for its page to fill instead.
  const innerContent = !hasPanel ? null : nav.pagePanel ? (
    <InnerPanelSlot key={activeNav} />
  ) : (
    <InnerSidebarContent key={activeNav} nav={nav} />
  )

  // The drawer has no aside around its copy of the panel, so a page's panel
  // carries its name itself there.
  const drawerContent = nav?.pagePanel ? (
    <InnerPanelSlot key={activeNav} label={nav.pagePanel} />
  ) : (
    innerContent
  )

  return (
    <InnerSidebarProvider>
      <HeaderActionsProvider>
        <DetailPanelProvider>
          <InnerPanelProvider>
            {/* Sidebar */}
            <AppSidebar
              subApps={subApps}
              activeNav={activeNav}
              innerContent={drawerContent}
              footerActions={!showHeader && <HeaderActionsSlot />}
            />
            <InnerSidebarRailToggle absent={!hasPanel} />

            <SidebarInset className="overflow-hidden border border-border shadow-none md:peer-data-[variant=inset]:shadow-none">
              {/* A hidden side panel extends off-screen. Focus must only scroll the inner content. */}
              <div
                data-slot="detail-layout"
                className="flex min-h-0 min-w-0 flex-1 overflow-clip"
              >
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  {showHeader && (
                    <AppHeader section={activeItem} page={activePage} />
                  )}

                  <div className="flex flex-1 grow flex-col overflow-hidden md:flex-row">
                    <InnerSidebar
                      label={nav?.pagePanel ?? `${activeLabel} navigation`}
                      absent={!hasPanel}
                    >
                      {innerContent}
                    </InnerSidebar>

                    <div
                      ref={page}
                      className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
                    >
                      {children}
                    </div>
                  </div>
                </div>
                <DetailPanelSlot />
              </div>
            </SidebarInset>
          </InnerPanelProvider>
        </DetailPanelProvider>
      </HeaderActionsProvider>
    </InnerSidebarProvider>
  )
}
