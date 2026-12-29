import { z } from "zod"
import { mailRequest } from "../api/api"

/** Browser subscription keys stay in the platform; only the authenticated API receives them. */
export const pushSupported = () =>
  window.isSecureContext &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window

/** 在用户决定是否订阅之前，只读取服务器配置和浏览器现有订阅。 */
export async function readMailPush(signal: AbortSignal) {
  const { publicKey } = await mailRequest(
    "/push/config",
    "GET",
    z.object({ publicKey: z.string() }),
    signal
  )
  const worker = await navigator.serviceWorker.getRegistration("/")
  const subscription = await worker?.pushManager.getSubscription()
  return { publicKey, subscribed: !!subscription }
}

/** 仅由用户主动开启时申请权限，使用设置页已确认的推送公钥。 */
export async function enableMailPush(publicKey: string) {
  if (
    Notification.permission !== "granted" &&
    (await Notification.requestPermission()) !== "granted"
  )
    throw new Error("请在浏览器设置中允许通知")
  await navigator.serviceWorker.register("/mail-worker.js", { scope: "/" })
  const worker = await navigator.serviceWorker.ready
  const existing = await worker.pushManager.getSubscription()
  let subscription = existing
  if (!subscription) {
    const bytes = Uint8Array.from(
      atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")),
      (char) => char.charCodeAt(0)
    )
    subscription = await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytes,
    })
  }
  try {
    await mailRequest(
      "/push/subscriptions",
      "POST",
      z.null(),
      undefined,
      subscription.toJSON()
    )
  } catch (error) {
    // 否则重新读取本地订阅会把保存失败显示为已开启。已有订阅可能仍在使用，不能撤销。
    if (!existing) await subscription.unsubscribe()
    throw error
  }
}

/** 恢复当前会话已有的浏览器订阅，不触发权限申请。 */
export async function restoreMailPush(signal: AbortSignal) {
  if (!pushSupported() || Notification.permission !== "granted") return
  const worker = await navigator.serviceWorker.getRegistration("/")
  const subscription = await worker?.pushManager.getSubscription()
  if (subscription && !signal.aborted)
    await mailRequest(
      "/push/subscriptions",
      "POST",
      z.null(),
      signal,
      subscription.toJSON()
    )
}
export async function disableMailPush() {
  if (!pushSupported()) return
  const worker = await navigator.serviceWorker.getRegistration("/")
  const subscription = await worker?.pushManager.getSubscription()
  if (!subscription) return
  // Revoke the server binding before logout removes the authenticated cookie.
  await mailRequest("/push/subscriptions", "DELETE", z.null(), undefined, {
    endpoint: subscription.endpoint,
  })
  await subscription.unsubscribe()
}
