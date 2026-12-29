import { useEffect, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { SEED_WORKBENCH, workbenchSchema, type Workbench } from "./model"
export const WORKBENCH_STORAGE_KEY = "workbench.personal-demo.v1"
type Snapshot = {
  data: Workbench
  status: "loading" | "ready" | "error"
  error: string | null
}
let snapshot: Snapshot = {
  data: SEED_WORKBENCH,
  status: "loading",
  error: null,
}
const listeners = new Set<() => void>()
/** Track subscribers to the shared browser preferences. */
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
/** Replace the snapshot before notifying React subscribers. */
const publish = (next: Partial<Snapshot>) => {
  snapshot = { ...snapshot, ...next }
  listeners.forEach((listener) => listener())
}

/** Load profile and notification preferences, preserving unknown legacy fields. */
export const loadWorkbench = () => {
  try {
    const saved = localStorage.getItem(WORKBENCH_STORAGE_KEY)
    const data = workbenchSchema.parse(
      saved ? JSON.parse(saved) : SEED_WORKBENCH
    )
    toast.dismiss("workbench-load")
    publish({ data, status: "ready", error: null })
  } catch {
    publish({
      status: "error",
      error: "数据读取失败，请检查存储权限后重试。",
    })
    toast.error(snapshot.error, {
      id: "workbench-load",
      action: { label: "重试", onClick: loadWorkbench },
    })
  }
}

/** Subscribe to browser-local workbench preferences. */
export function useWorkbench() {
  const current = useSyncExternalStore(subscribe, () => snapshot)
  useEffect(() => {
    if (snapshot.status === "loading") loadWorkbench()
  }, [])
  return current
}
/** Persist a validated change before notifying subscribers. */
export const updateWorkbench = (update: (current: Workbench) => Workbench) => {
  if (snapshot.status !== "ready") return false
  try {
    const proposed = update(snapshot.data)
    if (proposed === snapshot.data) return true
    const next = workbenchSchema.parse(proposed)
    localStorage.setItem(WORKBENCH_STORAGE_KEY, JSON.stringify(next))
    publish({ data: next, error: null })
    return true
  } catch {
    publish({
      error: "保存失败，请检查本地存储空间和浏览器权限后重试。此次修改未保存。",
    })
    toast.error("保存失败", {
      description: "此次修改未保存，请检查存储空间后重试。",
    })
    return false
  }
}
