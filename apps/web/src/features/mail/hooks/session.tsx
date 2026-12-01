import { useEffect, useLayoutEffect } from "react"
import { useLocation } from "react-router"
import { useAuth } from "@/features/auth/hooks/auth-context"
import { loadMail, setMailUser } from "../model/store"
import { restoreMailPush } from "../model/push"
import {
  notifyResourceChange,
  resourceIsActive,
} from "@/lib/requests/invalidation"
import { onPageResume } from "@/lib/requests/page-resume"

/** 身份清理常驻；邮件监听与订阅恢复仅在相关页面启用。 */
export function MailSession() {
  const { user, refresh } = useAuth()
  const { pathname } = useLocation()
  const active = [
    "/mail",
    "/dashboard",
    "/workflows",
    "/settings/notifications",
  ].includes(pathname)
  const userId = user?.id ?? null
  useLayoutEffect(() => {
    setMailUser(userId, refresh)
    return () => setMailUser(null)
  }, [userId, refresh])
  useEffect(() => {
    if (!userId || !active) return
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
  }, [userId, active])
  return null
}
