import {
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent"
import { addTool } from "./tools.ts"

/**
 * 创建会话
 * @param apiKey 模型ApiKey
 * @returns
 */
export async function createSession(apiKey: string) {
  const modelRuntime = await ModelRuntime.create({
    modelsPath: null,
    allowModelNetwork: false,
  })
  await modelRuntime.setRuntimeApiKey("deepseek", apiKey)
  const model = modelRuntime.getModel("deepseek", "deepseek-flash")
  if (!model) {
    throw new Error("模型加载失败")
  }

  // 加载Runtime的一些资源信息
  const cwd = process.cwd()
  const settingsManager = SettingsManager.inMemory({
    cacheWarming: "off",
    retry: {
      enabled: false,
    },
  })
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: getAgentDir(),
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noThemes: true,
    noPromptTemplates: true,
    systemPrompt:
      "你是一个简洁的中文助手，保持多轮上下文。涉及数字加法时调用 add 工具，以工具结果为准，再给出最终回答。",
    appendSystemPrompt: [],
  })
  await resourceLoader.reload()

  const { session } = await createAgentSession({
    cwd,
    modelRuntime,
    model,
    thinkingLevel: "off",
    resourceLoader,
    tools: ["add"],
    customTools: [addTool],
    sessionManager: SessionManager.inMemory(cwd),
  })

  return session
}
