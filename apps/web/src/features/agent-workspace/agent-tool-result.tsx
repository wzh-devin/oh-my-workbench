import type { DEMO_CONTENT } from "./agent-demo"

type DemoToolOutput =
  (typeof DEMO_CONTENT)[keyof typeof DEMO_CONTENT]["tools"][number]["output"]

/** 将现有工具返回展示为可读结果，避免将调试载荷铺进对话。 */
export function AgentToolResult({
  output,
  tasks,
}: {
  output: DemoToolOutput
  tasks: string[]
}) {
  const entries =
    "subjects" in output
      ? output.subjects
      : "tasks" in output
        ? output.tasks
        : "created" in output
          ? tasks
          : undefined

  if (entries) {
    return entries.length ? (
      <ul className="flex min-w-0 list-disc flex-col gap-1 pl-4 leading-5 [overflow-wrap:anywhere]">
        {entries.map((entry) => (
          <li key={entry}>{entry}</li>
        ))}
      </ul>
    ) : (
      <p className="leading-5">没有相关条目。</p>
    )
  }

  if ("suggestion" in output && output.suggestion) {
    return (
      <p className="leading-5 [overflow-wrap:anywhere]">
        发现 {output.issues} 处问题：{output.suggestion}
      </p>
    )
  }

  return null
}
