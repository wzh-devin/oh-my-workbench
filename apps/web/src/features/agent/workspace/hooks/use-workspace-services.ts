import { useEffect, useState } from "react"
import { JOB_STATUS } from "@workbench/agent-tools/enums"
import { workspaceApi, type WorkspaceService } from "../api/workspace-api"

const pollMs = 1500

/** Watches Agent-launched services for the active session while the resource card or service drawer is open. */
export function useWorkspaceServices(
  workspaceId?: string,
  sessionId?: string,
  enabled = true
) {
  const [state, setState] = useState<{
    workspaceId?: string
    sessionId?: string
    services: WorkspaceService[]
    error: string
  }>({ services: [], error: "" })
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!workspaceId || !sessionId || !enabled) return
    const controller = new AbortController()
    let timer: number
    /** Polls sequentially and keeps only active services owned by the current session. */
    const poll = async () => {
      try {
        const items = await workspaceApi.listServices(
          workspaceId,
          controller.signal,
          sessionId
        )
        if (controller.signal.aborted) return
        setState({
          workspaceId,
          sessionId,
          services: items.filter(
            (item) =>
              item.status !== JOB_STATUS.CANCELLED &&
              item.sessionId === sessionId
          ),
          error: "",
        })
        timer = window.setTimeout(poll, pollMs)
      } catch (cause) {
        if (controller.signal.aborted) return
        setState((current) => ({
          workspaceId,
          sessionId,
          services:
            current.workspaceId === workspaceId &&
            current.sessionId === sessionId
              ? current.services
              : [],
          error: cause instanceof Error ? cause.message : "无法读取服务状态",
        }))
        timer = window.setTimeout(poll, 3 * pollMs)
      }
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [workspaceId, sessionId, enabled, revision])

  /** Requests an immediate refresh after a user action. */
  const refresh = () => setRevision((value) => value + 1)

  /** Removes a killed service immediately so the card updates without waiting for the next poll. */
  const removeService = (jobId: string) =>
    setState((current) => ({
      ...current,
      services: current.services.filter((item) => item.jobId !== jobId),
    }))

  const matching =
    state.workspaceId === workspaceId && state.sessionId === sessionId
  return {
    services: matching ? state.services : [],
    error: matching ? state.error : "",
    refresh,
    removeService,
  }
}
