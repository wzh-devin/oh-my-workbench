export type StorageStatistics = {
  quota: number
  measuredAt: string
  categories: { name: string; bytes: number }[]
}

export type AgentSettingsClient = {
  install(signal: AbortSignal): Promise<void>
  storage(signal: AbortSignal): Promise<StorageStatistics>
}

/** 默认设置客户端占位：不返回本地假数据，待接入真实插件与存储后端接口。 */
export const settingsClient: AgentSettingsClient = {
  async install(_signal: AbortSignal) {
    throw new Error("插件安装接口尚未接入")
  },
  async storage(_signal: AbortSignal): Promise<StorageStatistics> {
    return {
      quota: 0,
      measuredAt: new Date().toISOString(),
      categories: [],
    }
  },
}
