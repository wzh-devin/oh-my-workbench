import { AgentSettings } from "@/features/agent-settings/agent-settings"
import { AgentSettingsProvider } from "@/features/agent-settings/settings-state"
import { useAuth } from "@/features/auth/auth-context"

export default function AgentSettingsPage() {
  const { user } = useAuth()
  return (
    <AgentSettingsProvider key={user?.id}>
      <AgentSettings />
    </AgentSettingsProvider>
  )
}
