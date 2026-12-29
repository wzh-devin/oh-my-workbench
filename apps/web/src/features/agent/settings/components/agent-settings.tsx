import { useEffect } from "react"
import { Link, useParams } from "react-router"
import { ArrowLeftIcon } from "lucide-react"
import { HeaderActions } from "@/components/app-shell/header-actions"
import { InnerPanel } from "@/components/app-shell/inner-panel"
import { InnerSidebarNav } from "@/components/app-shell/inner-sidebar-nav"
import { buttonVariants } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import NotFound from "@/pages/not-found"
import { AGENT_SETTINGS_ITEMS } from "../model/settings-nav"
import { ArchivedSessions } from "./archive/archived-sessions"
import { ModelServices } from "./models/model-services"
import { PluginMarketplace } from "./plugins/plugin-marketplace"
import "../styles/agent-settings.css"

/** 模型设置独占二级导航展示服务商，其余页面共用 Agent 设置导航。 */
export function AgentSettings() {
  const { section } = useParams()
  const { setOpenMobile } = useSidebar()
  const item = AGENT_SETTINGS_ITEMS.find((entry) => entry.id === section)
  useEffect(() => {
    setOpenMobile(false)
  }, [section, setOpenMobile])
  if (!item) return <NotFound />
  return (
    <>
      <title>{item.label} · Agent · 个人工作台</title>
      <HeaderActions>
        <Link
          to="/agent"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeftIcon aria-hidden="true" />
          返回会话
        </Link>
      </HeaderActions>
      {section === "models" ? (
        <ModelServices />
      ) : (
        <>
          <InnerPanel>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <InnerSidebarNav
                sections={[
                  {
                    id: "settings",
                    title: "Agent 设置",
                    items: AGENT_SETTINGS_ITEMS,
                  },
                ]}
                activeItem={item.id}
                onItemChange={() => {}}
              />
            </div>
          </InnerPanel>
          <section
            data-agent-settings
            aria-label={item.label}
            className={`mx-auto flex w-full flex-col py-4 ${section === "plugins" ? "max-w-5xl gap-5" : "max-w-3xl gap-6"}`}
          >
            {section === "plugins" && <PluginMarketplace />}
            {section === "archive" && (
              <>
                <h1 className="text-base font-semibold tracking-tight">
                  {item.label}
                </h1>
                <ArchivedSessions />
              </>
            )}
          </section>
        </>
      )}
    </>
  )
}
