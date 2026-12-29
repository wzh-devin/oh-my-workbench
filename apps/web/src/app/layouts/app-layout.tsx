import { Outlet } from "react-router"

import { AppShell } from "@/components/app-shell/app-shell"
import { RequireAuth } from "@/features/auth/components/require-auth"
import { WorkspaceProvider } from "@/components/workspace/workspace-provider"
import { AgentWorkspaceProvider, AgentPanel } from "@/features/agent/workspace"
import { AppDirectoryProvider } from "@/features/subapps/model/market"

/** Share My Apps navigation and market data across authenticated routes and the agent panel. */
export function AppLayout() {
  return (
    <RequireAuth>
      <AppDirectoryProvider>
        <WorkspaceProvider>
          <AgentWorkspaceProvider>
            <AppShell>
              <Outlet />
            </AppShell>
            <AgentPanel />
          </AgentWorkspaceProvider>
        </WorkspaceProvider>
      </AppDirectoryProvider>
    </RequireAuth>
  )
}
