import type { AgentMessage } from "@mariozechner/pi-agent-core"
import type { Api, Model, Usage } from "@mariozechner/pi-ai"
import {
  RUN_CONTEXT_PART_TYPE,
  RUN_CONTEXT_ROLE,
  type RunContextMessage,
  type RunInput,
} from "./types.ts"

/** 历史助手消息的占位用量（仅用于满足 Pi 消息结构，不参与计费统计）。 */
const emptyUsage: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
  },
}

/** 提取单条消息中的纯文本内容；遇到未支持的片段类型直接拒绝，避免静默丢失输入。 */
function extractText(message: RunContextMessage): string {
  if (
    !message.parts.length ||
    message.parts.some((part) => part.type !== "text")
  ) {
    throw new Error("unsupported context part")
  }
  return message.parts.map((part) => part.text).join("\n")
}

/**
 * 将 Go 传入的有序上下文拆分为 Pi Agent 所需的历史消息列表与当前轮 prompt。
 * 约束：context 末尾必须对应本次请求的 userMessageId。
 */
export function buildPiContext(
  input: RunInput,
  model: Model<Api>
): { messages: AgentMessage[]; prompt: string } {
  const current = input.context.at(-1)
  if (
    !current ||
    current.messageId !== input.userMessageId ||
    current.role !== RUN_CONTEXT_ROLE.USER
  ) {
    throw new Error("invalid run context")
  }

  // 除末尾当前输入外，其余历史消息按角色转为 Pi 的 AgentMessage。
  const messages: AgentMessage[] = input.context.slice(0, -1).map((item) => {
    if (item.role === RUN_CONTEXT_ROLE.USER) {
      return {
        role: RUN_CONTEXT_ROLE.USER,
        content: extractText(item),
        timestamp: 0,
      }
    }
    if (item.role === RUN_CONTEXT_ROLE.ASSISTANT) {
      return {
        role: RUN_CONTEXT_ROLE.ASSISTANT,
        content: [
          { type: RUN_CONTEXT_PART_TYPE.TEXT, text: extractText(item) },
        ],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: emptyUsage,
        stopReason: "stop",
        timestamp: 0,
      }
    }
    throw new Error("invalid context role")
  })

  return { messages, prompt: extractText(current) }
}
