import { useEffect, useLayoutEffect } from "react"
import { useLocation } from "react-router"
import { useAuth } from "@/features/auth/hooks/auth-context"
import { setAssetUser } from "../model/store"
import { restoreUploadQueue, setUploadUser } from "../model/upload-queue"

/** 登录态切换时同步清除资产快照和上传 Worker，避免跨账户内容泄漏。 */
export function AssetSession() {
  const { pathname } = useLocation()
  const { user, refresh } = useAuth(),
    userId = user?.id ?? null
  useLayoutEffect(() => {
    setAssetUser(userId, refresh)
    setUploadUser(userId)
    return () => {
      setAssetUser(null)
      setUploadUser(null)
    }
  }, [userId, refresh])
  useEffect(() => {
    if (userId && pathname === "/assets") restoreUploadQueue()
  }, [userId, pathname])
  return null
}
