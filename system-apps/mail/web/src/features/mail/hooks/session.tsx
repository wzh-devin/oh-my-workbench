import { useEffect, useLayoutEffect } from "react"
import { loadMail, setMailUser } from "../model/store"
import { restoreMailPush } from "../model/push"
import {
  notifyResourceChange,
  resourceIsActive,
} from "@/lib/requests/invalidation"
import { onPageResume } from "@/lib/requests/page-resume"

/** 仅在网关识别当前会话后监听邮件并恢复订阅。 */
export function MailSession({ userId }: { userId: string }) {
  useLayoutEffect(() => {
    setMailUser(userId)
    return () => setMailUser(null)
  }, [userId])
  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    const events = new EventSource("/api/mail/events")
    let debounce: ReturnType<typeof setTimeout> | undefined
    const reload = () => {
      clearTimeout(debounce)
      debounce = setTimeout(() => {
        notifyResourceChange("mail")
        if (resourceIsActive("mail")) void loadMail(true)
      }, 200)
    }
    events.addEventListener("changed", reload)
    // Polling is only a browser fallback; background collection and Web Push stay server-owned.
    const fallback = window.setInterval(() => {
      if (
        events.readyState !== EventSource.OPEN &&
        document.visibilityState === "visible"
      )
        reload()
    }, 30000)
    // 健康的事件流已负责变化通知；仅断线恢复时额外补读。
    const stop = onPageResume(() => {
      if (events.readyState !== EventSource.OPEN) reload()
    })
    void restoreMailPush(controller.signal).catch(() => {
      /* The explicit enable action owns permission/configuration errors. */
    })
    return () => {
      controller.abort()
      events.close()
      clearTimeout(debounce)
      window.clearInterval(fallback)
      stop()
    }
  }, [userId])
  return null
}
