import { defineTool } from "@earendil-works/pi-coding-agent"
import Type from "typebox"

export const addNumbersTool = defineTool({
  name: "add_numbers",
  label: "加法器",
  description: "这是一个两位数加法器，可以计算两位数的加法",
  parameters: Type.Object({
    x: Type.Number({
      description: "第一个数",
    }),
    y: Type.Number({
      description: "第二个数",
    }),
  }),
  async execute(_toolCallId, { x, y }, signal) {
    signal?.throwIfAborted()

    const sum = x + y
    if (!Number.isFinite(sum)) {
      throw new Error("计算结果超出范围")
    }

    return {
      content: [
        {
          type: "text",
          text: String(sum),
        },
      ],
      details: {
        sum,
      },
    }
  },
})
