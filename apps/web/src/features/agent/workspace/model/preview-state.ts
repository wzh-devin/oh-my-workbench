import type { AgentReference } from "./agent-state"
import type { AgentRepositoryChanges } from "./resources"
import type { WorkspaceService } from "../api/workspace-api"

export type AgentPreviewTab =
  | {
      id: string
      kind: "file"
      reference: Extract<AgentReference, { kind: "file" }>
    }
  | { id: string; kind: "document" }
  | {
      id: string
      kind: "changes"
      repository: AgentRepositoryChanges
      path?: string
    }
  | {
      id: string
      kind: "service"
      workspaceId: string
      service: WorkspaceService
    }

type PreviewState = { tabs: AgentPreviewTab[]; activeId: string; open: boolean }
type PreviewAction =
  | { type: "open"; tab: AgentPreviewTab }
  | { type: "select" | "close"; id: string }
  | { type: "visibility"; open: boolean }
  | { type: "reset" }

export const initialPreview: PreviewState = {
  tabs: [],
  activeId: "",
  open: false,
}

/** 页签只保存引用与选择；生成文档仍由会话保存，收起不丢失已打开文件。 */
export function previewReducer(
  state: PreviewState,
  action: PreviewAction
): PreviewState {
  switch (action.type) {
    case "open": {
      const exists = state.tabs.some((tab) => tab.id === action.tab.id)
      return {
        tabs: exists
          ? state.tabs.map((tab) =>
              tab.id === action.tab.id ? action.tab : tab
            )
          : [...state.tabs, action.tab],
        activeId: action.tab.id,
        open: true,
      }
    }
    case "select":
      return state.tabs.some((tab) => tab.id === action.id)
        ? { ...state, activeId: action.id, open: true }
        : state
    case "close": {
      const index = state.tabs.findIndex((tab) => tab.id === action.id)
      if (index < 0) return state
      const tabs = state.tabs.filter((tab) => tab.id !== action.id)
      return {
        tabs,
        activeId:
          state.activeId === action.id
            ? (tabs[Math.max(0, index - 1)]?.id ?? "")
            : state.activeId,
        open: tabs.length > 0 && state.open,
      }
    }
    case "visibility":
      return { ...state, open: action.open }
    case "reset":
      return initialPreview
  }
}
