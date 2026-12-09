// AI Elements (Vercel), Apache-2.0. Source and local adaptations: ./README.md
"use client"

import { Alert, AlertDescription } from "@/components/reui/alert"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Disclosure as Collapsible,
  DisclosureContent as CollapsibleContent,
  DisclosureTrigger as CollapsibleTrigger,
  DisclosureChevron,
} from "./disclosure"
import { cn } from "cn"
import type { DynamicToolUIPart, ToolUIPart } from "ai"
import { CircleAlertIcon, LoaderCircleIcon, WrenchIcon } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"
import { isValidElement } from "react"

export type ToolProps = ComponentProps<typeof Collapsible>

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible
    className={cn("group/tool not-prose w-full min-w-0", className)}
    {...props}
  />
)

export type ToolPart = ToolUIPart | DynamicToolUIPart

export type ToolHeaderProps = {
  title?: string
  detail?: ReactNode
  filePath?: string
  onOpenFile?: () => void
  icon?: ReactNode
  className?: string
} & (
  | { type: ToolUIPart["type"]; state: ToolUIPart["state"]; toolName?: never }
  | {
      type: DynamicToolUIPart["type"]
      state: DynamicToolUIPart["state"]
      toolName: string
    }
)

const statusPrefixes: Record<ToolPart["state"], string> = {
  "approval-requested": "待确认 · ",
  "approval-responded": "已确认 · ",
  "input-available": "正在",
  "input-streaming": "待",
  "output-available": "已",
  "output-denied": "已取消 · ",
  "output-error": "失败 · ",
}

export const ToolHeader = ({
  className,
  title,
  detail,
  filePath,
  onOpenFile,
  icon,
  type,
  state,
  toolName,
  ...props
}: ToolHeaderProps) => {
  const derivedName =
    type === "dynamic-tool" ? toolName : type.split("-").slice(1).join("-")

  const fileName = filePath?.split(/[/\\]/).pop() || filePath
  const content = (
    <>
      <span
        className="mr-0.5 flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5 [&_svg]:stroke-[1.5]"
        aria-hidden="true"
      >
        {state === "input-available" ? (
          <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
        ) : state === "output-error" ? (
          <CircleAlertIcon className="size-3.5" />
        ) : (
          (icon ?? <WrenchIcon className="size-3.5" />)
        )}
      </span>
      <span className="shrink-0">
        {statusPrefixes[state]}
        {title ?? derivedName}
      </span>
      {filePath ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger
              render={
                onOpenFile ? (
                  <ButtonPrimitive
                    type="button"
                    aria-label={`打开文件 ${filePath}`}
                    onClick={onOpenFile}
                  />
                ) : (
                  <span />
                )
              }
              className={cn(
                "min-w-0 cursor-pointer truncate decoration-muted-foreground/40 underline-offset-4 transition-colors outline-none group-focus-visible/disclosure-trigger:text-foreground group-focus-visible/disclosure-trigger:underline hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline",
                onOpenFile &&
                  "underline decoration-dotted hover:decoration-solid focus-visible:decoration-solid"
              )}
            >
              {fileName}
            </TooltipTrigger>
            <TooltipContent className="font-mono [overflow-wrap:anywhere]">
              <span>{filePath}</span>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : detail ? (
        <span className="min-w-0 truncate">{detail}</span>
      ) : null}
      {!onOpenFile && <DisclosureChevron />}
    </>
  )

  if (onOpenFile) {
    return (
      <div
        className={cn(
          "flex min-w-0 items-center gap-1.5 py-1 text-xs leading-4 text-muted-foreground",
          className
        )}
      >
        {content}
      </div>
    )
  }

  return (
    <CollapsibleTrigger
      type="button"
      aria-description={filePath}
      className={cn(
        "w-fit max-w-full gap-1.5 text-xs hover:text-muted-foreground",
        className
      )}
      {...props}
    >
      {content}
    </CollapsibleTrigger>
  )
}

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <CollapsibleContent
    className={cn(
      "flex min-w-0 flex-col gap-2 py-2 pl-6 text-xs text-muted-foreground",
      className
    )}
    {...props}
  />
)

export type ToolInputProps = ComponentProps<"div"> & {
  input: ToolPart["input"]
}

export const ToolInput = ({ className, input, ...props }: ToolInputProps) => (
  <div
    className={cn("flex flex-col gap-2 overflow-hidden", className)}
    {...props}
  >
    <h4 className="text-xs text-muted-foreground">参数</h4>
    <pre className="overflow-x-auto font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap">
      {JSON.stringify(input, null, 2)}
    </pre>
  </div>
)

export type ToolOutputProps = ComponentProps<"div"> & {
  output: ToolPart["output"]
  errorText: ToolPart["errorText"]
}

export const ToolOutput = ({
  className,
  output,
  errorText,
  ...props
}: ToolOutputProps) => {
  if (!(output || errorText)) {
    return null
  }

  let Output = <div>{output as ReactNode}</div>

  if (typeof output === "object" && !isValidElement(output)) {
    Output = (
      <pre className="overflow-x-auto font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap">
        {JSON.stringify(output, null, 2)}
      </pre>
    )
  } else if (typeof output === "string") {
    Output = (
      <pre className="overflow-x-auto font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap">
        {output}
      </pre>
    )
  }

  return (
    <div className={cn("flex flex-col gap-2", className)} {...props}>
      <h4 className="text-xs text-muted-foreground">
        {errorText ? "失败" : "结果"}
      </h4>
      {errorText ? (
        <Alert variant="destructive">
          <AlertDescription>{errorText}</AlertDescription>
        </Alert>
      ) : (
        Output
      )}
    </div>
  )
}
