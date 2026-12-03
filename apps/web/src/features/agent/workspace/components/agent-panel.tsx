import { lazy, Suspense } from "react"
import { useLocation, useNavigate } from "react-router"
import { Maximize2Icon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { useAgentWorkspace } from "../hooks/agent-provider"
import type { AgentReference } from "../model/agent-state"

const Conversation = lazy(() =>
  import("./chat/agent-conversation").then((module) => ({
    default: module.AgentConversation,
  }))
)

/** 业务页面按需加载同一会话；展开只改变展示位置，不重建会话。 */
export function AgentPanel() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { active, panelOpen, setPanelOpen, openPreview } = useAgentWorkspace()
  const expand = () => {
    setPanelOpen(false)
    navigate(active?.saved ? `/agent/chat/${active.id}` : "/agent")
  }
  const preview = (reference: AgentReference | null) => {
    openPreview(reference)
    expand()
  }
  const isAgentPage =
    pathname === "/agent" || pathname.startsWith("/agent/chat/")
  return (
    <Sheet open={panelOpen && !isAgentPage} onOpenChange={setPanelOpen}>
      <SheetContent
        showCloseButton={false}
        className="gap-0 data-[side=right]:w-full"
      >
        <div className="flex min-w-0 items-center gap-2 border-b p-3">
          <SheetTitle className="min-w-0 flex-1 truncate">
            {active?.title ?? "Agent"}
          </SheetTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="展开 Agent 页面"
            onClick={expand}
          >
            <Maximize2Icon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="关闭 Agent"
            onClick={() => setPanelOpen(false)}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
        <Suspense
          fallback={
            <div className="flex flex-col gap-4 p-4">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          }
        >
          <Conversation
            compact
            onPreview={preview}
            onOpenDocument={() => preview(null)}
          />
        </Suspense>
      </SheetContent>
    </Sheet>
  )
}
