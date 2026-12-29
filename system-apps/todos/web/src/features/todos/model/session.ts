import { z } from "zod"
import { setTodoUser } from "./store"
let date: Intl.DateTimeFormat
/** Resolve dates using the application's configured time zone. */
export function workspaceDate() {
  return date.format(new Date())
}
/** Bind the signed browser session before mounting the task store. */
export async function startSession() {
  const response = await fetch("/api/session", { cache: "no-store" })
  if (!response.ok) throw new Error("请从工作台重新打开待办")
  const session = z
    .object({ id: z.string().min(1), timeZone: z.string() })
    .parse(await response.json())
  date = new Intl.DateTimeFormat("sv-SE", { timeZone: session.timeZone })
  setTodoUser(session.id, async () => {
    setTodoUser(null)
    window.location.reload()
  })
}
