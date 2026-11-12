import type { ProviderPresetId } from "./provider-presets"

export const PROTOCOLS = [
  { value: "openai", label: "OpenAI Chat Completions" },
  { value: "openai-responses", label: "OpenAI Responses" },
  { value: "anthropic", label: "Anthropic Messages" },
  { value: "gemini", label: "Gemini" },
  { value: "ollama", label: "Ollama" },
]

export type ProviderConfig = {
  id: string
  presetId: ProviderPresetId
  name: string
  protocol: string
  baseUrl: string
  credentialConfigured: boolean
  previewConnection: "untested" | "success" | "error"
}
export type ModelConfig = {
  id: string
  providerId: string
  modelId: string
  name: string
  previewVerified: boolean
}
export type StorageStatistics = {
  quota: number
  measuredAt: string
  categories: { name: string; bytes: number }[]
}

/** 预览延迟可取消，关闭页面或修改测试输入后不再提交过期结果。 */
const waitForPreview = (signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("已取消", "AbortError"))
      return
    }
    const abort = () => {
      window.clearTimeout(timer)
      reject(new DOMException("已取消", "AbortError"))
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort)
      resolve()
    }, 400)
    signal.addEventListener("abort", abort, { once: true })
  })

// shortcut: 仅内存交互预览，不调用供应商、安装程序或磁盘；接入真实服务时替换此适配器。
export const previewClient = {
  async testProvider(baseUrl: string, signal: AbortSignal) {
    await waitForPreview(signal)
    if (new URL(baseUrl).hostname.endsWith(".invalid"))
      throw new Error("连接失败，请检查服务地址后重试。")
  },
  async testModel(modelId: string, signal: AbortSignal) {
    await waitForPreview(signal)
    if (modelId === "preview-unavailable")
      throw new Error("模型调用失败，请检查模型 ID 后重试。")
  },
  async models(signal: AbortSignal) {
    await waitForPreview(signal)
    return [
      { modelId: "general", name: "通用模型" },
      { modelId: "reasoning", name: "推理模型" },
    ]
  },
  async install(signal: AbortSignal) {
    await waitForPreview(signal)
  },
  async storage(signal: AbortSignal): Promise<StorageStatistics> {
    await waitForPreview(signal)
    return {
      quota: 2_147_483_648,
      measuredAt: new Date().toISOString(),
      categories: [
        { name: "会话附件", bytes: 174_325_760 },
        { name: "生成文件", bytes: 39_616_512 },
        { name: "插件包", bytes: 61_931_520 },
        { name: "缓存", bytes: 12_845_056 },
      ],
    }
  },
}
