import { useNavigate } from "react-router"
import { BlocksIcon, ChartNoAxesCombinedIcon, StoreIcon } from "lucide-react"
import type { InnerNavSection } from "@/components/app-shell/data"
import { InnerPanel } from "@/components/app-shell/inner-panel"
import { InnerSidebarNav } from "@/components/app-shell/inner-sidebar-nav"
import { ScrollArea } from "@/components/ui/scroll-area"
import { APP_SCOPE, MARKET_PATH } from "../model/types"

const center: InnerNavSection = {
  id: "center",
  title: "应用中心",
  items: [
    {
      id: APP_SCOPE.ALL,
      label: "我的应用",
      href: "/apps",
      icon: <BlocksIcon aria-hidden="true" />,
    },
    {
      id: APP_SCOPE.MONITOR,
      label: "运行监控",
      href: "/apps?view=" + APP_SCOPE.MONITOR,
      icon: <ChartNoAxesCombinedIcon aria-hidden="true" />,
    },
    {
      id: APP_SCOPE.MARKET,
      label: "应用市场",
      href: MARKET_PATH,
      icon: <StoreIcon aria-hidden="true" />,
    },
  ],
}

/** 应用中心始终可达，第二组按上下文显示应用快捷入口或当前应用的操作页面。 */
export function AppNavigation({
  active,
  section,
}: {
  active: string
  section: InnerNavSection
}) {
  const navigate = useNavigate()
  return (
    <InnerPanel>
      <ScrollArea className="min-h-0 flex-1">
        <InnerSidebarNav
          sections={section.items.length ? [center, section] : [center]}
          activeItem={active}
          onItemChange={navigate}
        />
      </ScrollArea>
    </InnerPanel>
  )
}
