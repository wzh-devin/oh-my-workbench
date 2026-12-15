import type { AppFailure } from "./enums.ts"

/** Execute one app, skill or MCP action at the Go policy boundary, keyed by its mode. */
export type ActionInvoker = (
  toolCallId: string,
  appMode: string,
  argsJson: string,
  signal?: AbortSignal
) => Promise<{ modelData: string; receipt: string }>

/** Fail a tool call; callers must annotate the binding with this type so TypeScript narrows after it. */
export type FailCall = (
  id: string,
  reason: AppFailure,
  message: string
) => never

/** Track why each call of a tool family failed, so the stored receipt records the category, never the arguments. */
export function createFailures() {
  const failures = new Map<string, AppFailure>()
  return {
    /** Record why a call failed, then fail it with the message the model sees. */
    fail(id: string, reason: AppFailure, message: string): never {
      failures.set(id, reason)
      throw new Error(message)
    },
    /** Take the recorded reason once. A call Pi rejected before execution has none: its arguments failed the schema. */
    take(id: string, fallback: AppFailure): AppFailure {
      const reason = failures.get(id) ?? fallback
      failures.delete(id)
      return reason
    },
  }
}
