"use client"

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react"

import { AGENT_RECORDS, type AgentRecord } from "@/lib/workspace/agents"

type WorkspaceContextValue = {
  agents: AgentRecord[]
  setAgents: Dispatch<SetStateAction<AgentRecord[]>>
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

/** Share the agent registry across signed-in routes until the workspace unmounts. */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [agents, setAgents] = useState(AGENT_RECORDS)

  const value = useMemo(() => ({ agents, setAgents }), [agents])

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext)
  if (!context) {
    throw new Error("useWorkspace must be used inside <WorkspaceProvider>")
  }
  return context
}
