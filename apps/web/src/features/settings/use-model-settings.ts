import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { z } from "zod"
import {
  modelSettingsApi,
  ModelSettingsError,
  type ModelConnectionInput,
  type ModelSettings,
  type ModelSettingsDraft,
} from "./model-settings"

/** 字段校验和接口异常共用一次通知，避免把校验对象直接展示给用户。 */
const errorMessage = (error: unknown, fallback: string) =>
  error instanceof z.ZodError
    ? (error.issues[0]?.message ?? fallback)
    : error instanceof Error
      ? error.message
      : fallback

/** 配置按需读取与 CAS 保存；过期请求取消，冲突重载时保留弹窗草稿。 */
export const useModelSettings = () => {
  const [setting, setSetting] = useState<ModelSettings | null>(null)
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [action, setAction] = useState<"save" | "test" | null>(null)
  const [revision, setRevision] = useState(0)
  const mutation = useRef<AbortController | null>(null)
  useEffect(() => () => mutation.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    void modelSettingsApi.get(controller.signal).then(
      (saved) => {
        if (controller.signal.aborted) return
        setSetting(saved)
        setStatus("ready")
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        setStatus("error")
        toast.error(errorMessage(error, "读取模型配置失败，请重试"))
      }
    )
    return () => controller.abort()
  }, [revision])
  const reload = () => {
    setStatus("loading")
    setRevision((value) => value + 1)
  }

  /** 单次提交整份配置；响应确认后才更新页面，失败返回空值以保留草稿。 */
  const save = async (draft: ModelSettingsDraft, message: string) => {
    if (!setting || status !== "ready" || mutation.current) return null
    const controller = new AbortController()
    mutation.current = controller
    setAction("save")
    try {
      const saved = await modelSettingsApi.save(
        { ...draft, version: setting.version },
        controller.signal
      )
      if (controller.signal.aborted) return null
      setSetting(saved)
      toast.success(message)
      return saved
    } catch (error) {
      if (controller.signal.aborted) return null
      if (error instanceof ModelSettingsError && error.status === 409) reload()
      toast.error(errorMessage(error, "保存模型配置失败，请重试"))
      return null
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (!controller.signal.aborted) setAction(null)
    }
  }

  /** 密钥经已登录 API 测试；不写入页面配置或浏览器存储。 */
  const testConnection = async (input: ModelConnectionInput) => {
    if (mutation.current) return null
    const controller = new AbortController()
    mutation.current = controller
    setAction("test")
    try {
      await modelSettingsApi.test(input, controller.signal)
      if (controller.signal.aborted) return null
      return true
    } catch {
      if (controller.signal.aborted) return null
      return false
    } finally {
      if (mutation.current === controller) mutation.current = null
      if (!controller.signal.aborted) setAction(null)
    }
  }

  return {
    setting,
    status,
    pending: action === "save",
    testing: action === "test",
    reload,
    save,
    testConnection,
  }
}
