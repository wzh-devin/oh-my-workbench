import { useEffect, useLayoutEffect } from "react"
import { setAssetUser } from "../model/store"
import { restoreUploadQueue, setUploadUser } from "../model/upload-queue"

/** 登录态切换时同步清除资产快照和上传 Worker，避免跨账户内容泄漏。 */
export function AssetSession({ userId }: { userId: string }) {
  useLayoutEffect(() => {
    setAssetUser(userId)
    setUploadUser(userId)
    return () => {
      setAssetUser(null)
      setUploadUser(null)
    }
  }, [userId])
  useEffect(() => {
    if (userId) restoreUploadQueue()
  }, [userId])
  return null
}
