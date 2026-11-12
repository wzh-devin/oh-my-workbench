import {
  BookOpenIcon,
  FilePenLineIcon,
  ListTodoIcon,
  MailIcon,
  SearchIcon,
} from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolOutput,
  type ToolPart,
} from "@/components/ai-elements/tool"
import { DEMO_CONTENT, type DemoScenario } from "./agent-demo"
import type { AgentReference } from "./agent-state"
import { AgentFilePreview } from "./agent-file-preview"
import { AgentToolResult } from "./agent-tool-result"

const icons = {
  work: [MailIcon, ListTodoIcon, ListTodoIcon],
  code: [BookOpenIcon, SearchIcon, FilePenLineIcon],
}

/** 分组摘要只描述本组工具，不混入前后回复中的调用。 */
export const getDemoToolActivity = (
  tools: { title: string }[],
  states: ToolPart["state"][]
) => {
  const running = states.indexOf("input-available")
  if (running >= 0) return `正在${tools[running].title}`
  if (states.includes("output-error")) return "工具调用失败"
  if (states.includes("output-denied")) return "操作已取消"
  const completed = tools
    .filter((_, index) => states[index] === "output-available")
    .map((tool) => tool.title)
  const pending = states.indexOf("approval-requested")
  return (
    [
      completed.length ? `已${completed.join("、")}` : "",
      pending >= 0 ? `待确认${tools[pending].title}` : "",
    ]
      .filter(Boolean)
      .join("，") || "等待执行"
  )
}

/** 单独调用与批量调用共用同一文件、差异、结果和状态展示。 */
export function AgentDemoTool({
  scenario,
  index,
  state,
  responseId,
  onPreview,
}: {
  scenario: DemoScenario
  index: number
  state: ToolPart["state"]
  responseId: string
  onPreview: (reference: AgentReference) => void
}) {
  const content = DEMO_CONTENT[scenario]
  const tool = content.tools[index]
  const Icon = icons[scenario][index]
  const fileChange =
    "fileChange" in content && index === 2 ? content.fileChange : undefined
  const readFile =
    "fileChange" in content && index === 0
      ? content.fileChange.oldFile
      : undefined
  const header = (
    <ToolHeader
      title={readFile ? "读取" : tool.title}
      detail={tool.detail}
      filePath={"path" in tool.input ? tool.input.path : undefined}
      onOpenFile={
        readFile
          ? () =>
              onPreview({
                id: `${responseId}:${readFile.name}`,
                kind: "file",
                name: readFile.name,
                content: readFile.contents,
              })
          : undefined
      }
      icon={<Icon className="size-3.5" strokeWidth={1.5} />}
      type={`tool-${tool.name}`}
      state={state}
    />
  )
  if (readFile) return header

  return (
    <Tool defaultOpen={state === "output-error"}>
      {header}
      <ToolContent>
        {fileChange ? (
          <AgentFilePreview {...fileChange} />
        ) : state === "output-available" || state === "approval-requested" ? (
          <AgentToolResult output={tool.output} tasks={content.items} />
        ) : state === "output-error" ? (
          <ToolOutput output={undefined} errorText="工具调用失败，请重试。" />
        ) : state === "input-streaming" ? (
          <p className="leading-5">等待前序步骤完成。</p>
        ) : state === "output-denied" ? (
          <p className="leading-5">本次操作已取消。</p>
        ) : null}
        {state === "input-available" && (
          <div role="status" className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">
              正在{tool.title}…
            </span>
            <Skeleton className="h-4 w-3/4" />
          </div>
        )}
      </ToolContent>
    </Tool>
  )
}
