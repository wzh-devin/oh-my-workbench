import { Outlet } from "react-router"

import { AppShell } from "@/components/app-shell/app-shell"
import { RequireAuth } from "@/features/auth/components/require-auth"
import { WorkspaceProvider } from "@/components/workspace/workspace-provider"
import { AgentWorkspaceProvider, AgentPanel } from "@/features/agent/workspace"
import { MarketProvider } from "@/features/subapps/model/market"

/** Share one application catalog across all authenticated routes and the agent panel. */
export function AppLayout() {
  return (
    <RequireAuth>
      <MarketProvider>
        <WorkspaceProvider>
          <AgentWorkspaceProvider>
            <AppShell>
              <Outlet />
            </AppShell>
            <AgentPanel />
          </AgentWorkspaceProvider>
        </WorkspaceProvider>
      </MarketProvider>
    </RequireAuth>
  )
}
