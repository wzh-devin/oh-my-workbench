import { useId, useState } from "react"
import { BracesIcon } from "lucide-react"
import { toast } from "sonner"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Textarea } from "@/components/ui/textarea"
import { SandboxHelp } from "./sandbox-help"

const maxVariables = 128

/** Keep physical line numbers for feedback and preserve everything after the first equals sign. */
function inspectVariables(text: string) {
  const env: Record<string, string> = Object.create(null)
  const lines = text.split(/\r\n?|\n/)
  let count = 0
  let error: { line: number; message: string } | undefined
  for (const [index, line] of lines.entries()) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue
    count++
    if (error) continue

    const separator = line.indexOf("=")
    const key = separator < 0 ? "" : line.slice(0, separator).trim()
    const value = line.slice(separator + 1)
    let message = ""
    if (count > maxVariables) message = `最多可添加 ${maxVariables} 个环境变量`
    else if (separator < 0) message = "缺少等号"
    else if (!key) message = "请填写变量名"
    else if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key))
      message = "变量名限 128 个字母、数字或下划线，不能以数字开头"
    else if (key === "WORKSPACE_DIR" || key.startsWith("SANDBOX_"))
      message = "平台保留的变量名，请更换"
    else if (Object.hasOwn(env, key)) message = "变量名重复"
    else if (value.includes("\0")) message = "变量值不能包含空字符"

    if (message) error = { line: index + 1, message }
    else env[key] = value
  }
  return { env, count, lineCount: lines.length, error }
}

/** Validate the entire draft on submit even when its accordion is collapsed. */
export function readVariables(form: FormData) {
  const { env, error } = inspectVariables(String(form.get("env") ?? ""))
  if (error) throw new Error(`环境变量第 ${error.line} 行：${error.message}`)
  return env
}

/** Edit the sandbox variables as a single draft and show the first invalid assignment. */
export function EnvironmentVariables({
  env,
}: {
  env?: Record<string, string>
}) {
  const errorId = useId()
  const [text, setText] = useState(() =>
    Object.entries(env ?? {})
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")
  )
  const [submitted, setSubmitted] = useState(false)
  const { count, lineCount, error } = inspectVariables(text)
  // Allow the last assignment to be typed before reporting an incomplete line.
  const issue = submitted || error?.line !== lineCount ? error : undefined

  return (
    <Accordion
      keepMounted
      defaultValue={Object.keys(env ?? {}).length ? ["env"] : []}
    >
      <AccordionItem value="env">
        <div className="relative grid items-center">
          <AccordionTrigger type="button" className="items-center">
            <span className="flex items-center gap-2">
              <BracesIcon
                aria-hidden
                className="size-4 text-muted-foreground"
              />
              环境变量
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {count}
              </span>
            </span>
          </AccordionTrigger>
          <div className="absolute end-6">
            <SandboxHelp label="查看环境变量说明" title="环境变量">
              每行填写一个 KEY=value，可直接粘贴多行。空行和以 #
              开头的注释会被忽略。变量以明文保存，请勿填写密钥。
            </SandboxHelp>
          </div>
        </div>
        <AccordionContent className="grid min-w-0 gap-2">
          <Textarea
            ref={(field) => field?.setCustomValidity(error?.message ?? "")}
            name="env"
            aria-label="环境变量"
            aria-invalid={!!issue}
            aria-describedby={issue ? errorId : undefined}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            rows={4}
            placeholder={"NODE_ENV=development\nPORT=3000"}
            className="field-sizing-fixed min-w-0 resize-none bg-muted/20 font-mono text-sm leading-6"
            value={text}
            onChange={(event) => {
              setText(event.currentTarget.value)
              setSubmitted(false)
            }}
            onInvalid={(event) => {
              event.preventDefault()
              setSubmitted(true)
              // A collapsed sandbox section cannot show or focus the inline error.
              if (error && !event.currentTarget.getClientRects().length) {
                toast.error(`环境变量第 ${error.line} 行：${error.message}`)
              } else {
                event.currentTarget.focus()
              }
            }}
          />
          {issue && (
            <span
              id={errorId}
              role="alert"
              className="text-xs text-destructive"
            >
              第 {issue.line} 行：{issue.message}
            </span>
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
