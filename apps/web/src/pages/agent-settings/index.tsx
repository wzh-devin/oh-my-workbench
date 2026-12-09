import { AgentSettings } from "@/features/agent/settings"
import { AgentSettingsProvider } from "@/features/agent/settings"
import { useAuth } from "@/features/auth/hooks/auth-context"

export default function AgentSettingsPage() {
  const { user } = useAuth()
  return (
    <AgentSettingsProvider key={user?.id}>
      <AgentSettings />
    </AgentSettingsProvider>
  )
}
