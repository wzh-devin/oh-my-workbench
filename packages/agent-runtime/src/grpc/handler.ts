import { status } from "@grpc/grpc-js"
import type { AgentRuntimeHandlers } from "../generated/workbench/agent/v1/AgentRuntime.ts"
import { SessionError, SessionService } from "../agent/session.ts"
import { ZodError } from "zod"

const session = new SessionService()

const sessionStatus: Record<SessionError["code"], status> = {
  invalid: status.INVALID_ARGUMENT,
  missing: status.NOT_FOUND,
  busy: status.FAILED_PRECONDITION,
  generation: status.UNAVAILABLE,
}

function toGrpcError(error: unknown) {
  if (error instanceof SessionError) {
    return {
      code: sessionStatus[error.code],
      details: error.message,
    }
  }

  if (error instanceof ZodError) {
    return {
      code: status.INVALID_ARGUMENT,
      details: "模型配置无效",
    }
  }

  return {
    code: status.INTERNAL,
    details: "Agent Runtime 执行失败",
  }
}

export const handlers: AgentRuntimeHandlers = {
  async CreateSession(call, callback) {
    const { userId, config, toolNames } = call.request

    if (!userId?.trim() || !config) {
      callback({
        code: status.INVALID_ARGUMENT,
        details: "用户ID和模型配置不能为空",
      })
      return
    }

    if (toolNames.length > 0) {
      callback({
        code: status.UNIMPLEMENTED,
        details: "工具选择尚未接入",
      })
      return
    }

    if (call.cancelled) return

    try {
      const sessionId = await session.create(userId, config)
      if (call.cancelled) {
        session.close(userId, sessionId)
        return
      }
      callback(null, { sessionId })
    } catch (error) {
      const detail = error instanceof Error ? error.stack ?? error.message : "未知异常"
      console.error("AgentRuntime.CreateSession failed:", config.apiKey ? detail.replaceAll(config.apiKey, "[REDACTED]") : detail)
      if (!call.cancelled) callback(toGrpcError(error))
    }
  },

  async SendMessage(call, callback) {
    const { userId, sessionId, text } = call.request

    if (!userId?.trim() || !sessionId?.trim() || !text?.trim()) {
      callback({
        code: status.INVALID_ARGUMENT,
        details: "用户 ID、会话 ID 和消息不能为空",
      })
      return
    }

    if (call.cancelled) return

    const controller = new AbortController()
    const cancel = () => {
        return controller.abort()
    }

    try {
      const reply = await session.send(userId, sessionId, text, controller.signal)
      if (!call.cancelled) {
        callback(null, {
          text: reply,
        })
      }
    } catch (error) {
      if (!call.cancelled) callback(toGrpcError(error))
    } finally {
        call.removeListener("cancelled", cancel)
    }
  },
}
