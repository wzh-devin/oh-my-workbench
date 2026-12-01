import type { AgentToolOutput } from "../../model/agent-state"

/** 将标准工具返回渲染为可读结果，避免将原始调试载荷铺进对话。 */
export function AgentToolResult({ output }: { output: AgentToolOutput }) {
  if (output.entries) {
    return output.entries.length ? (
      <ul className="flex min-w-0 list-disc flex-col gap-1 pl-4 leading-5 [overflow-wrap:anywhere]">
        {output.entries.map((entry, index) => (
          <li key={`${index}-${entry}`}>{entry}</li>
        ))}
      </ul>
    ) : (
      <p className="leading-5">没有相关条目。</p>
    )
  }

  if (output.suggestion) {
    return (
      <p className="leading-5 [overflow-wrap:anywhere]">
        {output.issues !== undefined ? `发现 ${output.issues} 处问题：` : ""}
        {output.suggestion}
      </p>
    )
  }

  if (output.summary) {
    return (
      <p className="leading-5 [overflow-wrap:anywhere]">{output.summary}</p>
    )
  }

  return null
}
