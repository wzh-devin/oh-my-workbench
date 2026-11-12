/** 产品中的本地交互演示；这些值不是供应商 modelId，也不代表可调用模型。 */
export const DEMO_MODELS = [
  { value: "demo-general", label: "通用模型" },
  { value: "demo-code", label: "代码模型" },
]

export const DEMO_SCENARIOS = ["work", "code"] as const
export type DemoScenario = (typeof DEMO_SCENARIOS)[number]
export const DEMO_PHASES = [
  "planning",
  "reading",
  "reviewing",
  "approval",
  "writing",
  "complete",
  "failed",
  "stopped",
  "rejected",
] as const
export type DemoPhase = (typeof DEMO_PHASES)[number]
export type DemoEvent = "advance" | "approve" | "reject" | "retry" | "stop"

export const DEMO_STEP_MS = 900
export const getDemoTime = () =>
  Math.round(performance.timeOrigin + performance.now())
export const formatDemoDuration = (elapsedMs: number) => {
  const seconds = Math.floor(elapsedMs / 1000)
  const minutes = Math.floor(seconds / 60)
  return `${minutes ? `${minutes} 分钟 ` : ""}${seconds % 60} 秒`
}

/** 一处约束演示的生命周期，重复确认、重试和晚到的计时不会产生额外结果。 */
export const DEMO_TRANSITIONS: Record<
  DemoPhase,
  Partial<Record<DemoEvent, DemoPhase>>
> = {
  planning: { advance: "reading", stop: "stopped" },
  reading: { advance: "reviewing", stop: "stopped" },
  reviewing: { advance: "approval", stop: "stopped" },
  approval: { approve: "writing", reject: "rejected", stop: "stopped" },
  writing: { advance: "complete", stop: "stopped" },
  complete: { retry: "planning" },
  failed: { retry: "reading" },
  stopped: { retry: "planning" },
  rejected: { retry: "planning" },
}

export const isDemoRunning = (phase: DemoPhase) =>
  Boolean(DEMO_TRANSITIONS[phase].advance)

const code = `export function getPendingTasks(tasks: Task[]) {
  return tasks.filter((task) => !task.completed)
}
`

const originalCode = `export function getPendingTasks(tasks: Task[]) {
  return tasks.filter((task) => task.completed)
}
`

const taskChange = {
  oldFile: { name: "src/tasks.ts", contents: originalCode },
  newFile: { name: "src/tasks.ts", contents: code },
}

type DemoReply = { text: string; tools: number[] }
const workIntroduction =
  "我先检索未读邮件，提取需要跟进的事项，并合并重复待办。"
const codeIntroduction = "我先读取 tasks.ts，确认当前的筛选条件。"

export const DEMO_CONTENT = {
  work: {
    title: "邮件整理",
    request: "整理未读邮件，提取需要跟进的待办，再写一份摘要。",
    summary: workIntroduction,
    replies: [
      { text: workIntroduction, tools: [0, 1] },
      {
        text: "已整理出 3 项跟进事项。确认清单后，我会创建待办并生成摘要。",
        tools: [2],
      },
    ] satisfies DemoReply[],
    plan: ["检索待跟进邮件", "提取事项并整理优先级", "确认后生成待办与摘要"],
    tools: [
      {
        name: "mail.search",
        title: "检索邮件",
        detail: "收件箱 · 3 封邮件",
        input: { folder: "inbox", unread: true, mode: "demo" },
        output: {
          count: 3,
          subjects: ["项目排期更新", "设计评审反馈", "接口联调安排"],
        },
      },
      {
        name: "todos.prepare",
        title: "整理待办",
        detail: "3 项跟进事项",
        input: { source: "demo-mail", mergeDuplicates: true },
        output: {
          tasks: ["确认项目排期", "整理设计评审反馈", "确认接口联调时间"],
        },
      },
      {
        name: "todos.create",
        title: "创建待办",
        detail: "3 条待办",
        input: { mode: "demo", count: 3 },
        output: { simulated: true, created: 3, businessWrites: 0 },
      },
    ],
    approval: "创建 3 条待办？",
    items: ["确认项目排期", "整理设计评审反馈", "确认接口联调时间"],
    approveLabel: "创建待办",
    result: "已创建 **3 条待办**，并生成跟进摘要。可以打开文档查看。",
    document: {
      name: "邮件跟进摘要.md",
      path: "outputs/邮件跟进摘要.md",
      content:
        "## 邮件跟进摘要\n\n### 需要跟进\n\n- [ ] 确认项目排期\n- [ ] 整理设计评审反馈\n- [ ] 确认接口联调时间\n\n### 建议顺序\n\n先确认排期和联调时间，再统一整理评审反馈。\n",
    },
    sources: [
      { kind: "tool", title: "收件箱", href: "/mail" },
      { kind: "tool", title: "待办视图", href: "/todos" },
    ],
  },
  code: {
    title: "代码审查",
    request: "检查待办筛选函数，给出修改建议，并应用改动。",
    summary: codeIntroduction,
    replies: [
      { text: codeIntroduction, tools: [0] },
      {
        text: "当前条件会返回已完成的任务。我会检查边界，并准备一处筛选条件修改。",
        tools: [1, 2],
      },
    ] satisfies DemoReply[],
    plan: ["读取代码", "检查条件与边界", "确认后展示修改结果"],
    tools: [
      {
        name: "files.read",
        title: "读取文件",
        detail: "src/tasks.ts",
        input: { path: "src/tasks.ts", mode: "demo" },
        output: { file: "src/tasks.ts", lines: 3 },
      },
      {
        name: "code.inspect",
        title: "检查代码",
        detail: "未完成任务的筛选条件",
        input: { file: "src/tasks.ts", check: "pending-task-filter" },
        output: {
          issues: 1,
          suggestion: "未完成任务需要使用 !task.completed 进行筛选。",
        },
      },
      {
        name: "files.apply",
        title: "应用修改",
        detail: "src/tasks.ts",
        input: { path: "src/tasks.ts", mode: "demo" },
        output: { simulated: true, changedFiles: 1, diskWrites: 0 },
      },
    ],
    approval: "应用这项修改？",
    items: ["将筛选条件改为 !task.completed", "保留原数组，不修改任务状态"],
    approveLabel: "应用修改",
    result: "已应用修改。筛选结果现在包含未完成任务，修改说明已整理到文档中。",
    document: {
      name: "代码审查说明.md",
      path: "outputs/代码审查说明.md",
      content: `## 代码审查\n\n### 修改建议\n\n未完成任务应使用否定条件筛选：\n\n\`\`\`typescript\n${code}\n\`\`\`\n\n### 检查点\n\n- 空列表返回空列表\n- 不修改原数组\n- 已完成任务不会进入结果\n`,
    },
    sources: [
      {
        kind: "web",
        title: "Array.prototype.filter()",
        href: "https://developer.mozilla.org/zh-CN/docs/Web/JavaScript/Reference/Global_Objects/Array/filter",
      },
      { kind: "tool", title: "代码相关笔记", href: "/notes" },
    ],
    repository: {
      name: "oh-my-workbench",
      path: ".",
      files: [
        taskChange,
        {
          oldFile: { name: "src/components/TaskSummary.tsx", contents: "" },
          newFile: {
            name: "src/components/TaskSummary.tsx",
            contents: `type TaskSummaryProps = {
  pending: number
  completed: number
}

export function TaskSummary({ pending, completed }: TaskSummaryProps) {
  return (
    <section aria-label="任务统计">
      <span>{pending} 项待办</span>
      <span>{completed} 项已完成</span>
    </section>
  )
}
`,
          },
        },
        {
          oldFile: { name: "src/legacy/filters.ts", contents: originalCode },
          newFile: { name: "src/legacy/filters.ts", contents: "" },
        },
      ],
    },
    code,
    fileChange: taskChange,
  },
}
