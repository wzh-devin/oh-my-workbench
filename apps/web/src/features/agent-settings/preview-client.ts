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
