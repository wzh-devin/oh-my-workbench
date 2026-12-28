import { useState } from "react"
import { toast } from "sonner"
import { z } from "zod"
import { useAuth } from "@/features/auth/hooks/auth-context"
import { ACTION_EFFECT } from "@/features/subapps/model/types"
import { useMarket } from "@/features/subapps/model/market"
import { notifyResourceChange } from "@/lib/requests/invalidation"
import { workbenchRequest } from "./remote"

const ACTION = {
  CREATE: "tasks.create",
  DONE: "tasks.complete",
  SUMMARY: "tasks.summary",
  ACTIVITY: "tasks.activity",
} as const

/** Resolve a single catalog provider so reads and commands target the same installation. */
export function useTaskCapabilities() {
  const { entries } = useMarket()
  const providers = entries.filter(
    (item) =>
      item.external &&
      item.enabled &&
      item.installation &&
      Object.values(ACTION).some((name) => item.capabilities?.[name])
  )
  const target = providers.length === 1 ? providers[0] : undefined
  const app = target?.external && target.installation ? target : undefined
  const ops = app?.capabilities
  return {
    href: app?.href,
    installation: app?.installation,
    deployment: app?.deployment,
    available: ops?.[ACTION.SUMMARY] === ACTION_EFFECT.READ,
    activity: ops?.[ACTION.ACTIVITY] === ACTION_EFFECT.READ,
    canCreate: ops?.[ACTION.CREATE] === ACTION_EFFECT.WRITE,
    canComplete: ops?.[ACTION.DONE] === ACTION_EFFECT.WRITE,
  }
}

/** Share the pending state of explicit commands across a view. */
export function useTaskIntegration() {
  const app = useTaskCapabilities()
  const { refresh } = useAuth()
  const [busy, setBusy] = useState<string[]>([])
  /** Resolve an optional record on the same installation that supplied the list. */
  const href = (task?: string) => {
    if (!app.href) return "/apps"
    const link = new URL(app.href, window.location.origin)
    if (task)
      link.searchParams.set("return", "/?task=" + encodeURIComponent(task))
    return link.pathname + link.search
  }
  /** Dispatch one explicit user gesture and never replay a mutation after a lost response. */
  const submit = async (
    mode: typeof ACTION.CREATE | typeof ACTION.DONE,
    input: Record<string, unknown>
  ) => {
    if (
      !app.deployment ||
      !(mode === ACTION.CREATE ? app.canCreate : app.canComplete)
    )
      return
    const key = String(input.id ?? mode)
    if (busy.includes(key)) return
    setBusy((current) => [...current, key])
    try {
      const result = await workbenchRequest(
        "/tasks",
        z.object({ id: z.string().regex(/^[1-9]\d*$/) }),
        new AbortController().signal,
        refresh,
        {
          mode,
          input,
          installation: app.installation,
          deployment: app.deployment,
          requestId: crypto.randomUUID(),
        }
      )
      notifyResourceChange("todos")
      return result
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "请到待办中核对操作结果"
      )
    } finally {
      setBusy((current) => current.filter((id) => id !== key))
    }
  }
  return {
    ...app,
    href,
    busy,
    creating: busy.includes(ACTION.CREATE),
    /** Create from a dashboard title or an explicit mail conversion. */
    create: (input: { title: string; note?: string; sourceMailId?: string }) =>
      submit(ACTION.CREATE, input),
    /** Preserve optimistic concurrency across the application boundary. */
    complete: (item: { id: string; version: number }, done: boolean) =>
      submit(ACTION.DONE, { id: item.id, version: item.version, done }),
  }
}
