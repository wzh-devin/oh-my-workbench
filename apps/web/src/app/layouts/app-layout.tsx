import { Outlet } from "react-router"

import { AppShell } from "@/components/app-shell/app-shell"
import { RequireAuth } from "@/features/auth/components/require-auth"
import { WorkspaceProvider } from "@/components/workspace/workspace-provider"
import { AgentWorkspaceProvider } from "@/features/agent/workspace"
import { AgentPanel } from "@/features/agent/workspace"

export function AppLayout() {
  return (
    <RequireAuth>
      <WorkspaceProvider>
        <AgentWorkspaceProvider>
          <AppShell>
            <Outlet />
          </AppShell>
          <AgentPanel />
        </AgentWorkspaceProvider>
      </WorkspaceProvider>
    </RequireAuth>
  )
}
