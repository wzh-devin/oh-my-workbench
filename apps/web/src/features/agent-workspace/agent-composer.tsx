import { useId, useRef, useState, type Ref } from "react"
import { LinkIcon } from "lucide-react"
import { toast } from "sonner"
import {
  DropdownMenuGroup,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import {
  PromptInput,
  PromptInputActionAddAttachments,
  PromptInputActionMenu,
  PromptInputActionMenuContent,
  PromptInputActionMenuItem,
  PromptInputActionMenuTrigger,
  PromptInputBody,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputSelect,
  PromptInputSelectContent,
  PromptInputSelectItem,
  PromptInputSelectTrigger,
  PromptInputSelectValue,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input"
import { AgentAttachments } from "./agent-attachments"
import { useAgentWorkspace } from "./agent-provider"
import { AGENT_PAGES, type AgentReference } from "./agent-state"
import { DEMO_MODELS, getDemoTime } from "./agent-demo"

/** 仅展示本地模型选择交互，不请求目录、校验供应商或声明模型可用。 */
function ModelPicker() {
  const { active, dispatch } = useAgentWorkspace()
  const choice =
    DEMO_MODELS.find((model) => model.value === active?.model) ?? DEMO_MODELS[0]
  return (
    <PromptInputSelect
      value={choice.value}
      onValueChange={(value) => {
        if (active && typeof value === "string" && value)
          dispatch({ type: "model", id: active.id, value })
      }}
      items={DEMO_MODELS}
    >
      <PromptInputSelectTrigger
        aria-label="会话模型"
        className="max-w-48 min-w-0 shrink"
      >
        <PromptInputSelectValue placeholder="选择模型">
          {choice.label}
        </PromptInputSelectValue>
      </PromptInputSelectTrigger>
      <PromptInputSelectContent align="start">
        {DEMO_MODELS.map((item) => (
          <PromptInputSelectItem key={item.value} value={item.value}>
            {item.label}
          </PromptInputSelectItem>
        ))}
      </PromptInputSelectContent>
    </PromptInputSelect>
  )
}

const choiceScenario = (model: string) =>
  model === "demo-code" ? "code" : "work"

/** 输入与附件使用 AI Elements，草稿和引用继续由原会话管理。 */
export function AgentComposer({
  onPreview,
  inputRef,
}: {
  onPreview: (reference: AgentReference) => void
  inputRef?: Ref<HTMLTextAreaElement>
}) {
  const { active, activeRun, dispatch } = useAgentWorkspace()
  const inputId = useId()
  const pendingImports = useRef(0)
  const [reading, setReading] = useState(0)
  const [fileError, setFileError] = useState<string | null>(null)
  if (!active) return null

  /** 异步读取固定写回原会话；内容校验失败时不添加不完整附件。 */
  const importFiles = (files: File[]) => {
    const sessionId = active.id
    const selected = files.slice(
      0,
      Math.max(0, 8 - active.references.length - pendingImports.current)
    )
    setFileError(
      selected.length < files.length
        ? "最多添加 8 个引用，请先移除不需要的引用"
        : null
    )
    pendingImports.current += selected.length
    setReading(pendingImports.current)
    void Promise.all(
      selected.map(async (file) => {
        try {
          const content = await file.text()
          if (content.length > 40000 || content.includes("\u0000"))
            throw new Error("请选择不超过 4 万字符的文本文件")
          dispatch({
            type: "attach",
            id: sessionId,
            reference: {
              id: crypto.randomUUID(),
              kind: "file",
              name: file.name.slice(0, 200),
              content,
            },
          })
        } catch (error) {
          setFileError(
            error instanceof Error ? error.message : "文件读取失败，请重新添加"
          )
        } finally {
          pendingImports.current -= 1
          setReading(pendingImports.current)
        }
      })
    )
  }

  /** 提交只启动本地交互演示，不访问模型配置或运行接口。 */
  const submit = ({ text }: PromptInputMessage) => {
    if (!text.trim()) return
    if (activeRun || reading > 0) {
      toast.info(activeRun ? "请先停止当前任务" : "文件正在读取，请稍候")
      return
    }
    if (active.messages.length > 58) {
      toast.error("当前会话已达 60 条消息，请新建会话")
      return
    }
    dispatch({ type: "draft", id: active.id, value: text })
    dispatch({
      type: "send",
      id: active.id,
      messageId: crypto.randomUUID(),
      responseId: crypto.randomUUID(),
      scenario: choiceScenario(active.model),
      now: getDemoTime(),
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <PromptInput
        onSubmit={submit}
        resetOnSubmit={false}
        onFilesAdded={importFiles}
        accept=".md,.txt,.json,.ts,.tsx,.js,.jsx,.py,.go,.csv,.css,.html,.yaml,.yml"
        maxFileSize={128 * 1024}
        maxFiles={Math.max(0, 8 - active.references.length)}
        onError={(error) =>
          setFileError(
            error.code === "max_files"
              ? "最多添加 8 个引用，请先移除不需要的引用"
              : "请选择不超过 128 KB 的文本或代码文件"
          )
        }
      >
        {active.references.length > 0 && (
          <PromptInputHeader className="animate-in duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:duration-150">
            <AgentAttachments
              references={active.references}
              removable
              onPreview={onPreview}
            />
          </PromptInputHeader>
        )}
        <PromptInputBody>
          <label htmlFor={inputId} className="sr-only">
            发送给 Agent 的消息
          </label>
          <PromptInputTextarea
            ref={inputRef}
            id={inputId}
            required
            value={active.draft}
            maxLength={8000}
            onChange={(event) =>
              dispatch({
                type: "draft",
                id: active.id,
                value: event.target.value,
              })
            }
            placeholder={
              active.messages.length
                ? "补充要求，或继续下一步…"
                : "描述任务，添加页面或文件作为参考…"
            }
          />
        </PromptInputBody>
        <PromptInputFooter>
          <PromptInputTools>
            <PromptInputActionMenu>
              <PromptInputActionMenuTrigger aria-label="添加引用" />
              <PromptInputActionMenuContent side="top">
                <DropdownMenuGroup>
                  <PromptInputActionAddAttachments
                    label="添加文本文件"
                    disabled={active.references.length + reading >= 8}
                  />
                  <DropdownMenuSeparator />
                  {Object.values(AGENT_PAGES).map((page) => (
                    <PromptInputActionMenuItem
                      key={page.href}
                      disabled={active.references.length + reading >= 8}
                      onClick={() =>
                        dispatch({
                          type: "attach",
                          id: active.id,
                          reference: {
                            id: crypto.randomUUID(),
                            kind: "page",
                            ...page,
                          },
                        })
                      }
                    >
                      <LinkIcon aria-hidden="true" />
                      引用{page.name}视图
                    </PromptInputActionMenuItem>
                  ))}
                </DropdownMenuGroup>
              </PromptInputActionMenuContent>
            </PromptInputActionMenu>
            <ModelPicker />
          </PromptInputTools>
          <PromptInputSubmit
            aria-label={activeRun ? "停止生成" : "发送消息"}
            status={activeRun ? "streaming" : "ready"}
            onStop={() => {
              if (activeRun)
                dispatch({
                  type: "demo",
                  id: active.id,
                  responseId: activeRun.id,
                  event: "stop",
                  now: getDemoTime(),
                })
            }}
          />
        </PromptInputFooter>
      </PromptInput>
      {reading > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          正在读取文件…
        </p>
      )}
      {fileError && (
        <p role="alert" className="text-sm text-destructive">
          {fileError}
        </p>
      )}
    </div>
  )
}
