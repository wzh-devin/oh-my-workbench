"use client"

import { useTaskCapabilities } from "@/features/workbench/model/tasks"
import { saveSidebarAppOrder } from "@/features/subapps/model/navigation"
import { useMarket } from "@/features/subapps/model/market"
import { useState, type ReactNode } from "react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar"
import { Logo } from "@/components/shared/logo"

import { NAV_ITEMS, type NavItem } from "./data"
import { NavMain } from "./nav-main"
import { NavUser } from "./nav-user"
import { NotificationsPopover } from "./notifications-popover"

const visibleItems = NAV_ITEMS.filter((item) => !item.hidden)
const mainItems = visibleItems.filter((item) => !item.footer)
const footerItems = visibleItems.filter((item) => item.footer)

interface AppSidebarProps {
  subApps: NavItem[]
  activeNav: string
  /** Inner sidebar content, shown in the mobile drawer beside the nav icons */
  innerContent?: ReactNode
  /** 没有工作台顶栏时，在用户菜单上方放置页面操作。 */
  footerActions?: ReactNode
}

/** 桌面侧栏和移动抽屉共用固定的主导航与底部操作，子应用独立滚动。 */
export function AppSidebar({
  subApps,
  activeNav,
  innerContent,
  footerActions,
}: AppSidebarProps) {
  const { isMobile, openMobile } = useSidebar()
  const { hasActivity } = useMarket()
  const { activity } = useTaskCapabilities()

  // A tap on a rail item can close the drawer and change the route at once,
  // and the new section's panel may be empty. The drawer keeps the panel it
  // showed while it fades out, instead of blanking under the user's eyes; it
  // picks up the current one the next time it opens.
  const [held, setHeld] = useState(innerContent)

  if (openMobile && held !== innerContent) {
    setHeld(innerContent)
  }

  const drawerContent = openMobile ? innerContent : held

  return (
    <Sidebar className="top-0 bottom-0" variant="inset">
      <div className="flex h-full grow">
        <nav aria-label="Main" className="flex h-full flex-col">
          {/* In the mobile drawer the logo moves to the header instead. */}
          <SidebarHeader className="flex items-center justify-center py-3 in-data-[mobile=true]:hidden">
            <Logo />
          </SidebarHeader>

          <SidebarGroup>
            <NavMain label="主导航" items={mainItems} activeNav={activeNav} />
          </SidebarGroup>

          {subApps.length > 0 && (
            <SidebarSeparator className="mx-3 data-horizontal:w-auto" />
          )}
          <SidebarContent>
            {subApps.length > 0 && (
              <SidebarGroup>
                <NavMain
                  label="子应用"
                  items={subApps}
                  activeNav={activeNav}
                  onReorder={saveSidebarAppOrder}
                />
              </SidebarGroup>
            )}
          </SidebarContent>

          <SidebarFooter>
            {footerActions}
            <NavMain label="系统" items={footerItems} activeNav={activeNav} />
            {(hasActivity || activity) && <NotificationsPopover />}
            <NavUser />
          </SidebarFooter>
        </nav>

        {/* The section panel's copy for the mobile drawer. On desktop the
            panel is the aside beside the content, so this one is not mounted
            there at all. */}
        {isMobile && drawerContent && (
          <div className="flex w-(--sidebar-width-inner) shrink-0 flex-col overflow-hidden border-l border-border/60">
            {drawerContent}
          </div>
        )}
      </div>
    </Sidebar>
  )
}
