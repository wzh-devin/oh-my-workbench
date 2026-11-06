import { defineTool } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"

export const addTool = defineTool({
  name: "add",
  label: "加法器",
  description: "计算两个数字的和",
  parameters: Type.Object({
    a: Type.Number(),
    b: Type.Number(),
  }),
  async execute(_id, { a, b }) {
    console.log("_id: ", _id)
    const result = a + b
    if (!Number.isFinite(result)) {
      throw new Error("结果超出数值范围")
    }
    return {
      content: [
        {
          type: "text",
          text: String(result),
        },
      ],
      details: {
        result,
      },
    }
  },
})
