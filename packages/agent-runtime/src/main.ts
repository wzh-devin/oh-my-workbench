import { createSession } from "./agent.ts";

const apiKey = process.env.DEEPSEEK_API_KEY
if (!apiKey) throw new Error("请配置 DEEPSEEK_API_KEY")
const session = await createSession(apiKey)
const prompt = [
    "我叫devin，你需要记住这个名字，回复已经记住",
    "我叫什么名字？",
    "19 + 23等于多少？"
]

try {
    for (const text of prompt) {
        console.log("\n用户：", text);
        await session.prompt(text)
        const last = session.messages.at(-1);
        if (last?.role === "assistant" && last.stopReason === "error") {
            throw new Error("模型请求失败")
        }
        console.log("助手：", session.getLastAssistantText());
    }
    console.log("\n工具调用次数：", session.messages.filter((message) => message.role === "toolResult").length);
} finally {
    session.dispose()
}