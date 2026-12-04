import { useMemo, type ReactNode } from "react"
import {
  CodeBlock,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/reui/code-block/code-block"
import type { AgentToolOutput } from "../../model/agent-state"

/** 仅解析最外层 JSON；普通文本和未完整的流式参数原样保留为字符串。 */
function parseToolValue(value?: string): unknown {
  if (value === undefined) return null
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/** 完整入参与出参统一为 JSON；内容区限制为 12 行高度，滚动与复制仍保留全部数据。 */
export function AgentToolResult({
  argsJson,
  output,
  children,
}: {
  argsJson?: string
  output?: AgentToolOutput
  children?: ReactNode
}) {
  const code = useMemo(
    () =>
      JSON.stringify(
        {
          input: parseToolValue(argsJson),
          output:
            output?.summary !== undefined
              ? parseToolValue(output.summary)
              : (output ?? null),
        },
        null,
        2
      ),
    [argsJson, output]
  )

  // 大载荷只关闭语法高亮，避免解析文档时阻塞界面，不截断原始内容。
  return (
    <CodeBlock
      code={code}
      language="json"
      label="工具入参与出参"
      maxLines={12}
      highlight={code.length <= 50_000}
      className="min-w-0"
    >
      <CodeBlockHeader>
        <CodeBlockTitle className="flex-1">JSON</CodeBlockTitle>
        {children}
        <CodeBlockCopyButton labels={{ copy: "复制 JSON", copied: "已复制" }} />
      </CodeBlockHeader>
    </CodeBlock>
  )
}
