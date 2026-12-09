// AI Elements (Vercel), Apache-2.0. Source and local adaptations: ./README.md
"use client"

import {
  Disclosure as Collapsible,
  DisclosureContent as CollapsibleContent,
  DisclosureTrigger as CollapsibleTrigger,
  DisclosureChevron,
} from "./disclosure"
import { cn } from "cn"
import { BrainIcon } from "lucide-react"
import type { ComponentProps } from "react"
import { Streamdown } from "streamdown"

// 本页只展示静态处理摘要，省略上游未使用的流式计时和自动折叠功能。
export const Reasoning = ({
  className,
  ...props
}: ComponentProps<typeof Collapsible>) => (
  <Collapsible
    className={cn("group/reasoning not-prose mb-4", className)}
    {...props}
  />
)

export const ReasoningTrigger = ({
  className,
  children,
  ...props
}: ComponentProps<typeof CollapsibleTrigger>) => (
  <CollapsibleTrigger
    type="button"
    className={cn(
      "flex w-full items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground",
      className
    )}
    {...props}
  >
    <BrainIcon className="size-4" aria-hidden="true" />
    {children ?? "处理摘要"}
    <DisclosureChevron />
  </CollapsibleTrigger>
)

export const ReasoningContent = ({
  className,
  children,
  ...props
}: ComponentProps<typeof CollapsibleContent> & { children: string }) => (
  <CollapsibleContent
    className={cn("pt-4 text-sm text-muted-foreground", className)}
    {...props}
  >
    <Streamdown skipHtml mode="static">
      {children}
    </Streamdown>
  </CollapsibleContent>
)
