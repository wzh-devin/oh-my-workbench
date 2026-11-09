import {
  AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent"
import type { RuntimeModelConfig__Output } from "../generated/workbench/agent/v1/RuntimeModelConfig.ts"
import { createModel } from "./model.ts"
import { addNumbersTool } from "@workbench/agent-tools"

type SessionEntry = {
  uid: string
  session: AgentSession
  busy: boolean
}

export class SessionError extends Error {
  readonly code: "invalid" | "missing" | "busy" | "generation"

  constructor(code: SessionError["code"], message: string) {
    super(message)
    this.code = code
  }
}

export class SessionService {
  // 暂时先做内存中保存会话
  private readonly sessions = new Map<string, SessionEntry>()

  // 创建session会话
  async create(
    uid: string,
    config: RuntimeModelConfig__Output
  ): Promise<string> {
    if (!uid.trim()) {
      throw new SessionError("invalid", "用户不能为空")
    }

    const { modelRuntime, model } = await createModel(config)
    const cwd = process.cwd()
    const settingsManager = SettingsManager.inMemory()

    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir: getAgentDir(),
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPrompt: "你是一个中文助手，请清楚、简洁地回答用户。",
    })
    await resourceLoader.reload()

    const { session } = await createAgentSession({
      cwd,
      modelRuntime,
      model,
      settingsManager,
      resourceLoader,
      sessionManager: SessionManager.inMemory(cwd),
      tools: ["add_numbers"],
      customTools: [addNumbersTool],
    })

    this.sessions.set(session.sessionId, {
      uid,
      session,
      busy: false,
    })

    return session.sessionId
  }

  // 发送消息
  async send(
    uid: string,
    sessionId: string,
    text: string,
    signal?: AbortSignal
  ) {
    if (!text.trim()) {
      throw new SessionError("invalid", "消息不能为空")
    }

    const entry = this.get(uid, sessionId)
    if (entry.busy) {
      throw new SessionError("busy", "会话正在处理上条消息，请等待一会儿 ~ ~ ~")
    }
    signal?.throwIfAborted()

    const abort = () => {
      void entry.session.abort()
    }
    entry.busy = true
    signal?.addEventListener("abort", abort, {
      once: true,
    })

    try {
      await entry.session.prompt(text, {
        expandPromptTemplates: false,
        preflightResult: () => {
          if (signal?.aborted) abort()
        },
      })
      signal?.throwIfAborted()

      const reply = entry.session.messages.at(-1)
      if (
        reply?.role !== "assistant" ||
        reply.stopReason === "error" ||
        reply.stopReason === "aborted"
      ) {
        throw new SessionError("generation", "模型回复未完成，请重试")
      }

      return reply.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("")
    } catch (error) {
      signal?.throwIfAborted()
      throw error
    } finally {
      signal?.removeEventListener("abort", abort)
      entry.busy = false
    }
  }

  close(uid: string, sessionId: string): void {
    const entry = this.get(uid, sessionId)
    if (entry.busy) {
      throw new SessionError("busy", "请等待当前回复完成后关闭会话")
    }

    entry.session.dispose()
    this.sessions.delete(sessionId)
  }

  private get(uid: string, sessionId: string): SessionEntry {
    const entry = this.sessions.get(sessionId)
    if (!entry || entry.uid != uid) {
      throw new SessionError("missing", "会话不存在")
    }

    return entry
  }
}
